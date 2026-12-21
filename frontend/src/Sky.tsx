import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import * as THREE from 'three'
import { type Look, type Vec3, clamp, deg, rad, raDecOf, radiusFor, starRadius, starTint, unit, verticalFov } from './astro'
import { createEngineSound } from './engine'
import {
  APPROACH,
  BODY_MIN_PIXELS,
  BODY_SCALE,
  BOOST_SPEED,
  BRAKE_EASE,
  COAST_EASE,
  CREEP,
  DEPART,
  DRIFT_SECONDS,
  DRIFT_STEER,
  DRIFT_STEER_EASE,
  DRIFT_SPIN_EASE,
  DRIFT_SPIN_MAX,
  DRIFT_SPIN_PUSH,
  FLIGHT_FOV,
  FULL_SPEED,
  MEGA_SPEED,
  MAX_BODIES,
  MOUSE_STEER,
  RECORD_FLOATS,
  RETURN_SECONDS,
  REVERSE_BELOW,
  REVERSE_STEPS,
  ROLL_RATE,
  SATELLITES_FADE_FROM,
  SATELLITES_GONE,
  SATELLITE_SHELL,
  SLING_EASE,
  SLING_GAIN,
  SLING_MAX,
  SLING_SECONDS,
  STANDOFF,
  STEER_EASE,
  STICK_TURN_RATE,
  TARGET_ALLOWANCE,
  TARGET_MARGIN,
  THROTTLE_STEPS,
  THRUST_EASE,
  VIEW_RETURN,
  ULTRA_CHARGE,
  ULTRA_SPEED,
  WIDE_PASS,
  WORLD_EDGE,
  createShip,
  type ScanReply,
  type ScanRequest,
  type Telemetry,
} from './flight'

// A star with a name, from GET /sky/named; the bright-table ones are labelled
export interface NamedStar {
  ra: number
  dec: number
  mag: number
  name: string
  index: number // which record of GET /sky it is
  bright?: boolean // too bright for Gaia's normal pipeline; from its bright-star table
}

// One satellite's path across the sky: a unit vector per sample
export interface Track {
  label?: string // the Starlink swarm goes unlabelled
  path: Float32Array // x, y, z per sample
}

export interface Satellites {
  start: number // this clock's time (ms) at sample 0
  stepMs: number
  tracks: Track[]
}

export interface SkyHandle {
  // Turn to face a point, easing there along the shortest way round
  goTo: (ra: number, dec: number) => void
  // Move the throttle a step up or down; 0 cuts the engine
  throttle: (step: number) => void
  // 0 off, 1 boost, 2 mega boost, 3 ultra mega boost
  boost: (level: number) => void
  // Hand the mouse to the ship, so moving it steers, and start its sound. Must be called from a click.
  capture: () => void
  // Start a drift, or slingshot out of the one under way
  drift: () => void
  // The touch stick: -1..1 each way, right and up positive; 0, 0 when let go
  stick: (x: number, y: number) => void
}

interface Props {
  ref: Ref<SkyHandle>
  initial: Look
  named: NamedStar[]
  satellites: Satellites | null
  flying: boolean // true: leave Earth and fly; false: come home and look up from it
  muted: boolean // the ship's engine makes no sound
  onLook: (look: Look) => void // the view from Earth as it is now, a few times a second while it changes
  onProgress: (loaded: number, total: number) => void // stars arrived so far
  onError: (message: string) => void
  onCounts: (counts: { bright: number; satellites: number }) => void // what is on screen
  onTouched: () => void // the visitor has dragged or zoomed
  onFlight: (telemetry: Telemetry) => void // how the flight is going, a few times a second
  onHome: () => void // the ship is back
}

const RECORD_BYTES = RECORD_FLOATS * 4

export const MIN_FOV = 4 // degrees across the short edge; at this catalog's depth, closer is mostly empty
export const MAX_FOV = 75 // beyond this a flat projection stretches the edges badly

// Motion is eased everywhere, and capped where a jump would look wrong
const LOOK_EASE = 0.12 // seconds; how closely the view trails a drag
const ZOOM_EASE = 0.25 // seconds
const ZOOM_RATE = Math.LN2 * 1.2 // at most a little over a doubling of scale per second
const SLEW_SPEED = rad(40) // per second, when turning to somewhere else
const SLEW_ACCEL = rad(60) // per second squared, so a slew starts gently too
const SLEW_EASE = 0.6 // seconds; how a slew settles at the end
// Zooming in works like magnification: stars come up brighter, and fainter ones come into view.
// Each halving of the field is worth this many magnitudes.
const ZOOM_GAIN = 0.85
const HOME_FOV = 45.6 // the field at which stars are drawn at their plain brightness
const POLE_LIMIT = 88 // degrees of declination; from Earth north stays up, so the view can't pass over a pole

const LABEL_PLATE_ALPHA = 0.7 // how opaque the backing behind a label is
const WAKE_POINTS = 10 // points along each satellite's wake
const WAKE_SPACING = 0.5 // samples between them: the wake is where it was over the last ten seconds
const REPORT_MS = 250
const WHEEL_PER_STEP = 100 // pixels of wheel for one step of throttle
const LABEL_MAG = 1 // in flight, named stars that look at least this bright from the ship are labelled
const SUN = { absMag: 4.83, colour: 0.82 } // the one star Gaia cannot see; added by hand

// Stars are points sized by how bright they look from where the camera is, so the same
// shader serves the sky from Earth and the view from anywhere else
const VERTEX = /* glsl */ `
  attribute float absMag;
  attribute float seed;
  uniform float uTime;
  uniform float uDpr;
  uniform float uFloor;
  uniform float uGain;
  varying float vAlpha;
  varying float vFaint;
  varying float vCore;
  varying float vSize;

  void main() {
    vec4 fromCamera = modelViewMatrix * vec4(position, 1.0);
    float parsecs = length(fromCamera.xyz);
    if (parsecs < 2e-4) {
      // The star the camera is at or inside (the Sun, seen from Earth): not a dot in the sky
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
    float mag = absMag + 5.0 * log(parsecs) / log(10.0) - 5.0 - uGain;

    // Same curve as radiusFor() in astro.ts
    float radius = clamp(3.2 * pow(10.0, -0.18 * (mag - 2.0)), 0.35, 6.5);
    float brightness = clamp((10.0 - mag) / 8.0, 0.0, 1.0);

    // Two overlaid sine waves so the flicker doesn't look metronomic
    float phase = seed * 6.2831853;
    float speed = 0.6 + fract(seed * 7.31) * 1.2;
    float twinkle = 1.0 + 0.3 * (0.6 * sin(uTime * speed + phase) + 0.4 * sin(uTime * speed * 2.7 + phase * 1.3));

    float diameter = 2.0 * radius * uDpr * twinkle;
    float halo = radius > 1.6 ? 3.5 : 1.0; // a soft halo on the bright ones
    vAlpha = min(1.0, (uFloor + (1.0 - uFloor) * brightness) * twinkle);
    // A point can't be smaller than a pixel, so the faintest dim instead of shrinking
    vAlpha *= min(1.0, diameter * diameter);
    vFaint = radius < 1.0 ? 1.0 : 0.0;
    vCore = 1.0 / halo;
    vSize = max(diameter * halo, 1.0);
    gl_PointSize = vSize;
    gl_Position = projectionMatrix * fromCamera;
  }
`

const FRAGMENT = /* glsl */ `
  uniform vec3 uInk;
  uniform vec3 uFaintInk;
  varying float vAlpha;
  varying float vFaint;
  varying float vCore;
  varying float vSize;

  void main() {
    float fromCentre = length(gl_PointCoord - 0.5) * 2.0; // 0 at the centre, 1 at the edge
    float edge = min(vCore, 2.0 / vSize); // about a pixel of softening
    float core = vSize < 2.0 ? 1.0 : 1.0 - smoothstep(vCore - edge, vCore, fromCentre);
    float halo = vCore < 1.0 ? 0.16 * pow(max(0.0, 1.0 - fromCentre), 1.5) : 0.0; // fades out, no rim
    float alpha = max(vAlpha * core, halo);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(mix(uInk, uFaintInk, vFaint), alpha);
    #include <colorspace_fragment>
  }
`

// A star close enough to have a size: a low-poly ball, each facet shaded by how squarely
// it faces the viewer, in the star's own colour
const BODY_VERTEX = /* glsl */ `
  varying vec3 vView;
  varying vec3 vTint;

  void main() {
    vec4 fromCamera = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vView = fromCamera.xyz;
    vTint = instanceColor;
    gl_Position = projectionMatrix * fromCamera;
  }
`

const BODY_FRAGMENT = /* glsl */ `
  uniform vec3 uInk;
  uniform vec3 uBackground;
  varying vec3 vView;
  varying vec3 vTint;

  void main() {
    // One normal per facet, from the facet itself: that is what makes it look cut, not smooth
    vec3 normal = normalize(cross(dFdx(vView), dFdy(vView)));
    float facing = abs(dot(normal, normalize(vView)));
    vec3 light = mix(uInk, vTint, 0.55);
    gl_FragColor = vec4(mix(uBackground, light, 0.35 + 0.65 * facing * facing), 1.0);
    #include <colorspace_fragment>
  }
`

// Where a satellite is `sample` samples into its track (fractional), or null once the track runs out
function along(track: Track, sample: number, out: THREE.Vector3): THREE.Vector3 | null {
  const count = track.path.length / 3
  if (sample < 0 || sample > count - 1) return null
  const i = Math.min(Math.floor(sample), count - 2)
  const f = sample - i
  const p = track.path
  return out.set(
    p[i * 3] + (p[i * 3 + 3] - p[i * 3]) * f,
    p[i * 3 + 1] + (p[i * 3 + 4] - p[i * 3 + 1]) * f,
    p[i * 3 + 2] + (p[i * 3 + 5] - p[i * 3 + 2]) * f,
  )
}

const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10) // eases in and out, 0..1

export default function Sky({ ref, ...props }: Props) {
  const starsRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  // The draw loop reads the latest props through this, so new ones never restart it
  const live = useRef(props)
  useEffect(() => {
    live.current = props
  })
  const handle = useRef<SkyHandle>({ goTo: () => {}, throttle: () => {}, boost: () => {}, capture: () => {}, drift: () => {}, stick: () => {} })
  useImperativeHandle(
    ref,
    () => ({
      goTo: (ra, dec) => handle.current.goTo(ra, dec),
      throttle: (step) => handle.current.throttle(step),
      boost: (on) => handle.current.boost(on),
      capture: () => handle.current.capture(),
      drift: () => handle.current.drift(),
      stick: (x, y) => handle.current.stick(x, y),
    }),
    [],
  )

  useEffect(() => {
    const canvas = starsRef.current
    const overlay = overlayRef.current
    const ctx = overlay?.getContext('2d')
    if (!canvas || !overlay || !ctx) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    } catch {
      live.current.onError('this browser has no WebGL')
      return
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    renderer.setPixelRatio(dpr)
    renderer.autoClear = false // three layers are drawn each frame: the stars, the nearby ones as solids, the ship

    // Space is measured in parsecs with the Sun at the origin; the camera starts there
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, 1, 0.001, 1e7)
    camera.up.set(0, 0, 1) // north up

    const geometry = new THREE.BufferGeometry()
    geometry.setDrawRange(0, 0)
    const uniforms = {
      uTime: { value: 0 },
      uDpr: { value: dpr },
      uFloor: { value: 0.3 },
      uGain: { value: 0 },
      uInk: { value: new THREE.Color() },
      uFaintInk: { value: new THREE.Color() },
    }
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    const points = new THREE.Points(geometry, material)
    points.frustumCulled = false
    scene.add(points)

    // Nearby stars as solids. They are placed relative to the ship and seen by a camera that
    // never leaves the origin: a star's own coordinates, hundreds of parsecs from the Sun,
    // are too coarse to hold a ball a thousandth of a parsec across steady.
    const bodyScene = new THREE.Scene()
    const bodyCamera = new THREE.PerspectiveCamera(45, 1, 1e-7, 1e5)
    const bodyShape = new THREE.IcosahedronGeometry(1, 1) // 80 facets
    const bodyUniforms = { uInk: { value: new THREE.Color() }, uBackground: { value: new THREE.Color() } }
    const bodyMaterial = new THREE.ShaderMaterial({
      uniforms: bodyUniforms,
      vertexShader: BODY_VERTEX,
      fragmentShader: BODY_FRAGMENT,
      depthTest: false, // drawn farthest first instead; see below
      depthWrite: false,
    })
    const bodies = new THREE.InstancedMesh(bodyShape, bodyMaterial, MAX_BODIES)
    bodies.frustumCulled = false
    bodies.count = 0
    bodies.setColorAt(0, new THREE.Color(1, 1, 1)) // creates the per-star colour attribute
    bodyScene.add(bodies)

    const ship = createShip()
    const sound = createEngineSound()

    // ---- the stars arrive as a stream, brightest first, and are drawn as they come ----
    const abort = new AbortController()
    const scanner = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' })
    let stars: Float32Array | null = null // every record, the Sun's last; set once they have all arrived
    let sunIndex = -1
    let scanning = false // a question is with the worker
    let nearest = -1 // the star whose surface is closest to the ship
    let nearby: Int32Array = new Int32Array(0) // the stars big enough on screen to be solids
    scanner.onmessage = (event: MessageEvent<ScanReply>) => {
      scanning = false
      nearest = event.data.nearest
      nearby = event.data.bodies
    }

    const loadStars = async () => {
      const response = await fetch('/api/sky', { signal: abort.signal })
      if (!response.ok || !response.body) throw new Error(`${response.status} ${response.statusText}`)
      const total = Number(response.headers.get('X-Star-Count'))
      if (!Number.isInteger(total) || total <= 0) throw new Error('the sky came without a star count')

      // One more record than the catalog has, for the Sun
      const bytes = new Uint8Array((total + 1) * RECORD_BYTES)
      const floats = new Float32Array(bytes.buffer)
      const records = new THREE.InterleavedBuffer(floats, RECORD_FLOATS)
      geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(records, 3, 0))
      geometry.setAttribute('absMag', new THREE.InterleavedBufferAttribute(records, 1, 3))
      const seeds = new Float32Array(total + 1)
      for (let i = 0; i <= total; i++) seeds[i] = Math.random()
      geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 1))

      const reader = response.body.getReader()
      const size = total * RECORD_BYTES
      let received = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes.set(value.subarray(0, size - received), received)
        received = Math.min(received + value.length, size)
        const loaded = Math.floor(received / RECORD_BYTES)
        records.needsUpdate = true
        geometry.setDrawRange(0, loaded)
        live.current.onProgress(loaded, total)
      }
      if (received < size) throw new Error('the sky stopped arriving part way')

      floats.set([0, 0, 0, SUN.absMag, SUN.colour], total * RECORD_FLOATS)
      records.needsUpdate = true
      geometry.setDrawRange(0, total + 1)
      stars = floats
      sunIndex = total
      scanner.postMessage({ type: 'load', records: floats.slice() } satisfies ScanRequest)
    }
    loadStars().catch((error: unknown) => {
      if (!abort.signal.aborted) live.current.onError(error instanceof Error ? error.message : String(error))
    })

    // ---- from Earth: the view eases towards a goal that input moves ----
    const start = live.current.initial
    const dir = new THREE.Vector3(...unit(start.ra, start.dec))
    const goalDir = dir.clone()
    let fov = start.fov
    let goalFov = start.fov
    let slewing = false // turning to somewhere else, as opposed to following a drag
    let slewSpeed = 0

    const setGoal = (ra: number, dec: number) => {
      goalDir.set(...unit(ra, clamp(dec, -POLE_LIMIT, POLE_LIMIT)))
    }
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    // ---- in flight: a ship with a place, a heading and momentum ----
    let mode: 'earth' | 'flying' | 'returning' = 'earth'
    const position = new THREE.Vector3() // parsecs from the Sun
    const velocity = new THREE.Vector3() // parsecs a second
    const heading = new THREE.Quaternion() // which way the ship faces; free of any "up" once it has left
    const goalHeading = new THREE.Quaternion()
    // Which way the camera faces: the ship's heading, except in a drift, when the mouse swings it round the ship
    const view = new THREE.Quaternion()
    const aim = new THREE.Vector3() // from the ship to the star its nose is pointed at
    let target: { name: string; distance: number } | null = null
    const attitude = new THREE.Quaternion() // the ship's heading as the camera sees it
    let viewLoose = false // the camera has left its place behind the ship, or is on its way back
    let throttle = 0 // -REVERSE_STEPS..THROTTLE_STEPS
    let braking = false // throttle pulled back past zero while still moving forward
    let boost = 0 // 0 off, 1 boost, 2 mega boost, 3 ultra mega boost (once it has gathered)
    let lesser = 0 // the boost under the ultra: what Shift, F or the buttons ask for
    let ultraWanted = false // Space held, or its button on
    let charge = 0 // seconds the ultra mega boost has been gathering
    let boostHeld = false // Shift
    let megaHeld = false // F
    let ultraHeld = false // Space
    let rolling = 0 // 1 while A is held (roll left), -1 for D
    let nosing = 0 // 1 while W is held, -1 for S; they only turn the ship during a drift
    let stickX = 0 // the touch stick, -1..1; right and up positive
    let stickY = 0
    let yawSpin = 0 // degrees a second the ship is turning left, in a drift
    let pitchSpin = 0 // and nose-up
    let drift = 0 // seconds of drift left; 0 when the ship is flying normally
    let sling = 0 // seconds of slingshot left
    let slingSpeed = 0
    const toggleDrift = () => {
      if (mode !== 'flying') return
      if (drift > 0) {
        drift = 0
        sling = SLING_SECONDS
      } else if (sling <= 0) {
        drift = DRIFT_SECONDS
        // A boost left locked on by a touch button ends here; one a key is holding down carries on after
        if (!boostHeld && !megaHeld && !ultraHeld) {
          lesser = 0
          ultraWanted = false
        }
        yawSpin = pitchSpin = 0
        viewLoose = true
        slingSpeed = clamp(velocity.length() * SLING_GAIN, BOOST_SPEED, SLING_MAX)
      }
    }
    let wheel = 0 // wheel movement not yet turned into a throttle step
    let earthFov = start.fov // the zoom to go back to
    let returned = 0 // seconds into the jump home
    const leftFrom = new THREE.Vector3()
    const leftFacing = new THREE.Quaternion()
    const homeFacing = new THREE.Quaternion()

    // With a mouse, flight takes it over: moving it steers, and Escape gives it back (the
    // browser's own rule). Touch has nothing to capture; there a drag steers.
    const hasMouse = window.matchMedia('(pointer: fine)').matches
    const steering = () => document.pointerLockElement === canvas
    const capture = () => {
      sound.wake()
      if (!hasMouse || steering()) return
      try {
        // Older browsers return nothing here; newer ones a promise that fails if asked too soon after Escape
        const asked = canvas.requestPointerLock() as Promise<void> | undefined
        asked?.catch(() => {})
      } catch {
        // no capture: dragging still steers
      }
    }

    handle.current = {
      capture,
      goTo: (ra, dec) => {
        if (mode !== 'earth') return
        setGoal(ra, dec)
        if (still) dir.copy(goalDir) // no sweeping across the sky for those who asked for less motion
        slewing = true
        slewSpeed = 0
      },
      drift: toggleDrift,
      stick: (x, y) => {
        stickX = clamp(x, -1, 1)
        stickY = clamp(y, -1, 1)
      },
      throttle: (step) => {
        if (mode !== 'flying') return
        braking = false
        if (step === 0) {
          throttle = 0
          boost = lesser = charge = 0
          ultraWanted = false
          return
        }
        const next = throttle + Math.sign(step)
        if (next < 0 && throttle === 0) {
          // Reverse only engages once the ship has all but stopped; until then, pulling back brakes
          forward.set(0, 0, -1).applyQuaternion(heading)
          if (velocity.dot(forward) > FULL_SPEED * REVERSE_BELOW) {
            braking = true
            return
          }
        }
        throttle = clamp(next, -REVERSE_STEPS, THROTTLE_STEPS)
      },
      boost: (level) => {
        if (mode !== 'flying') return
        ultraWanted = level >= 3
        lesser = ultraWanted ? 0 : clamp(level, 0, 2)
      },
    }

    const resize = () => {
      const width = window.innerWidth
      const height = window.innerHeight
      renderer.setSize(width, height, false)
      camera.aspect = bodyCamera.aspect = ship.camera.aspect = width / height
      ship.camera.updateProjectionMatrix()
      overlay.width = width * dpr
      overlay.height = height * dpr
    }
    resize()
    window.addEventListener('resize', resize)

    // ---- input: drag to look or steer; wheel or pinch to zoom, or for throttle in flight ----
    const pointers = new Map<number, { x: number; y: number }>()
    let pinchDistance = 0
    const touched = () => live.current.onTouched()
    const turnAxis = new THREE.Vector3()
    const turn = new THREE.Quaternion()

    const onPointerDown = (event: PointerEvent) => {
      if (mode === 'flying') sound.wake()
      if (mode === 'flying' && event.pointerType === 'mouse' && event.button === 2) {
        capture()
        toggleDrift()
        return
      }
      if (mode === 'flying' && event.pointerType === 'mouse') capture() // a click on the sky takes the mouse back
      try {
        canvas.setPointerCapture(event.pointerId) // keeps the drag alive when the pointer leaves the window
      } catch {
        // a pointer that is already gone; the drag simply ends when it does
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        pinchDistance = Math.hypot(a.x - b.x, a.y - b.y)
      }
      canvas.style.cursor = 'grabbing'
    }
    const onPointerMove = (event: PointerEvent) => {
      const previous = pointers.get(event.pointerId)
      if (!previous) return
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (mode === 'returning') return

      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        const distance = Math.hypot(a.x - b.x, a.y - b.y)
        if (mode === 'earth' && pinchDistance > 0 && distance > 0) {
          goalFov = clamp((goalFov * pinchDistance) / distance, MIN_FOV, MAX_FOV)
        }
        pinchDistance = distance
        touched()
        return
      }

      // The sky follows the pointer: a pixel is this many degrees at the current zoom
      const degreesPerPixel = verticalFov(fov, camera.aspect) / window.innerHeight
      const dx = (event.clientX - previous.x) * degreesPerPixel
      const dy = (event.clientY - previous.y) * degreesPerPixel
      if (mode === 'flying') {
        // The ship turns about its own axes, so any direction can be reached and none is special.
        // In a drift the drag swings the camera round the ship instead.
        const turned = drift > 0 ? view : goalHeading
        turned.multiply(turn.setFromAxisAngle(turnAxis.set(0, 1, 0), rad(dx)))
        turned.multiply(turn.setFromAxisAngle(turnAxis.set(1, 0, 0), rad(dy))).normalize()
      } else {
        const goal = raDecOf(goalDir.toArray() as Vec3)
        const dec = clamp(goal.dec + dy, -POLE_LIMIT, POLE_LIMIT)
        // East is to the left when looking up, so dragging right brings up higher right ascensions
        setGoal(goal.ra + dx / Math.max(Math.cos(rad(dec)), 0.05), dec)
        slewing = false
      }
      touched()
    }
    const onMouseMove = (event: MouseEvent) => {
      if (mode !== 'flying' || !steering()) return
      // Captured, the mouse is a stick: right turns the nose right, forward (up) lifts it.
      // In a drift it turns the camera instead, round the ship, and W A S D turn the ship.
      const turned = drift > 0 ? view : goalHeading
      const gain = MOUSE_STEER * (drift > 0 ? DRIFT_STEER : 1)
      turned.multiply(turn.setFromAxisAngle(turnAxis.set(0, 1, 0), rad(-event.movementX * gain)))
      turned.multiply(turn.setFromAxisAngle(turnAxis.set(1, 0, 0), rad(-event.movementY * gain))).normalize()
    }
    const onPointerUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId)
      pinchDistance = 0
      if (pointers.size === 0) canvas.style.cursor = 'grab'
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY
      if (mode === 'flying') {
        wheel -= pixels // scrolling up is more throttle
        while (Math.abs(wheel) >= WHEEL_PER_STEP) {
          handle.current.throttle(Math.sign(wheel))
          wheel -= Math.sign(wheel) * WHEEL_PER_STEP
        }
      } else if (mode === 'earth') {
        goalFov = clamp(goalFov * Math.exp(pixels * 0.0015), MIN_FOV, MAX_FOV)
      }
      touched()
    }
    const onKey = (event: KeyboardEvent) => {
      if (mode !== 'flying' || event.ctrlKey || event.metaKey || event.altKey) return
      const down = event.type === 'keydown'
      if (down) sound.wake()
      const key = event.key.toLowerCase()
      if (key === 'a') rolling = down ? 1 : rolling === 1 ? 0 : rolling
      else if (key === 'd') rolling = down ? -1 : rolling === -1 ? 0 : rolling
      else if (event.key === 'Shift' || key === 'f' || key === ' ') {
        if (key === ' ') ultraHeld = down
        else if (key === 'f') megaHeld = down
        else boostHeld = down
        ultraWanted = ultraHeld
        lesser = megaHeld ? 2 : boostHeld ? 1 : 0
      }
      else if (key === 'w' || key === 's') {
        const way = key === 'w' ? 1 : -1
        nosing = down ? way : nosing === way ? 0 : nosing
        // Outside a drift these are the throttle
        if (down && !event.repeat && drift <= 0) handle.current.throttle(way)
      }
      else if (!down || event.repeat) return
      else if (event.key === 'ArrowUp') handle.current.throttle(1)
      else if (event.key === 'ArrowDown') handle.current.throttle(-1)
      else if (key === 'x') handle.current.throttle(0)
      else return
      event.preventDefault()
    }
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    document.addEventListener('mousemove', onMouseMove)
    const onMenu = (event: Event) => {
      if (mode !== 'earth') event.preventDefault() // in flight the right button is the drift
    }
    canvas.addEventListener('contextmenu', onMenu)
    // A phone only lets sound start, or start again, from the end of a touch, and the touch may be
    // on the stick or a button, not the sky. So any touch lifted anywhere while flying wakes it.
    const onRelease = () => {
      if (mode !== 'earth') sound.wake()
    }
    window.addEventListener('pointerup', onRelease)
    window.addEventListener('touchend', onRelease)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)

    // ---- drawing ----
    const rootStyle = getComputedStyle(document.documentElement)
    // CSS hands back colours in several notations mid-transition; a canvas normalises them
    const colourCache = new Map<string, string>()
    const css = (name: string): string => {
      const raw = rootStyle.getPropertyValue(name)
      let colour = colourCache.get(raw)
      if (colour === undefined) {
        ctx.fillStyle = raw
        colour = String(ctx.fillStyle)
        if (colourCache.size > 500) colourCache.clear()
        colourCache.set(raw, colour)
      }
      return colour
    }
    const background = new THREE.Color()
    const axis = new THREE.Vector3()
    const scratch = new THREE.Vector3()
    const wake = new THREE.Vector3()
    const forward = new THREE.Vector3()
    const toStar = new THREE.Vector3()
    const lookMatrix = new THREE.Matrix4()
    const ORIGIN = new THREE.Vector3()
    const spin = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    const placing = new THREE.Matrix4()
    const tint = new THREE.Color()
    const error = new THREE.Quaternion()

    // The star at `index`: where it is, how big it is drawn, and how far the ship is from it
    const starAt = (index: number) => {
      const records = stars as Float32Array
      const o = index * RECORD_FLOATS
      toStar.set(records[o] - position.x, records[o + 1] - position.y, records[o + 2] - position.z)
      return {
        distance: toStar.length(),
        radius: starRadius(records[o + 3], records[o + 4]) * BODY_SCALE,
        absMag: records[o + 3],
        colour: records[o + 4],
      }
    }

    // One step of flight: the engine pulls the ship's velocity towards where it points,
    // nearby stars hold its speed down, and nothing lets it inside one
    const fly = (dt: number) => {
      forward.set(0, 0, -1).applyQuaternion(heading)
      // The ultra mega boost has to be summoned: held, it gathers for a moment, then lets go
      charge = ultraWanted && drift <= 0 && sling <= 0 ? Math.min(ULTRA_CHARGE, charge + dt) : 0
      boost = charge >= ULTRA_CHARGE ? 3 : lesser
      const asked = boost === 3 ? ULTRA_SPEED : boost === 2 ? MEGA_SPEED : boost === 1 ? BOOST_SPEED : (FULL_SPEED * throttle) / THROTTLE_STEPS
      if (drift > 0) {
        // Cut loose: the ship carries on the way it was going, losing way, while it turns freely
        drift = Math.max(0, drift - dt)
        velocity.multiplyScalar(Math.exp(-dt / COAST_EASE))
      } else if (sling > 0) {
        sling -= dt
        velocity.lerp(scratch.copy(forward).multiplyScalar(slingSpeed), 1 - Math.exp(-dt / SLING_EASE))
      } else if (asked !== 0) velocity.lerp(scratch.copy(forward).multiplyScalar(asked), 1 - Math.exp(-dt / THRUST_EASE))
      else if (braking) velocity.multiplyScalar(Math.exp(-dt / BRAKE_EASE))
      else velocity.multiplyScalar(Math.exp(-dt / COAST_EASE)) // engine off: it keeps going, and slowly loses way

      if (stars && nearest >= 0) {
        const { distance, radius } = starAt(nearest)
        const speed = velocity.length()
        if (distance > 1e-12) toStar.divideScalar(distance)
        else toStar.copy(forward).negate() // dead centre: any way out will do
        const closing = speed > 0 ? velocity.dot(toStar) / speed : 0 // 1 straight at it, -1 straight away
        // How far from the star's centre this course passes: a wide miss is hardly held at all
        const miss = (distance * Math.sqrt(Math.max(0, 1 - closing * closing))) / (WIDE_PASS * radius)
        const hold = Math.max((distance - radius) * (closing > 0 ? APPROACH : DEPART), radius * CREEP) * (1 + miss * miss)
        if (speed > hold) velocity.multiplyScalar(hold / speed)
        if (distance < STANDOFF * radius) {
          // Too close (or, at the start, inside the Sun where Earth is): ease out to the standoff
          const inward = velocity.dot(toStar)
          if (inward > 0) velocity.addScaledVector(toStar, -inward)
          position.addScaledVector(toStar, -Math.min(radius * 1.5 * dt, STANDOFF * radius - distance))
        }
      }
      position.addScaledVector(velocity, dt)
      if (position.length() > WORLD_EDGE * 1.1) {
        // Past the last star there is nothing; the ship stops at the edge
        position.setLength(WORLD_EDGE * 1.1)
        velocity.set(0, 0, 0)
      }
      if (drift > 0) {
        // Drifting, W A S D push the ship's spin: nose up, left, down, right. The spin builds while
        // a key is held and carries on after, dying away slowly; the opposite key checks it.
        const fade = Math.exp(-dt / DRIFT_SPIN_EASE)
        const yawPush = clamp(rolling - stickX, -1, 1) // the touch stick pushes as the keys do
        const pitchPush = clamp(nosing + stickY, -1, 1)
        yawSpin = clamp(yawSpin * (yawPush ? 1 : fade) + yawPush * DRIFT_SPIN_PUSH * dt, -DRIFT_SPIN_MAX, DRIFT_SPIN_MAX)
        pitchSpin = clamp(pitchSpin * (pitchPush ? 1 : fade) + pitchPush * DRIFT_SPIN_PUSH * dt, -DRIFT_SPIN_MAX, DRIFT_SPIN_MAX)
        goalHeading.multiply(turn.setFromAxisAngle(turnAxis.set(0, 1, 0), rad(yawSpin * dt)))
        goalHeading.multiply(turn.setFromAxisAngle(turnAxis.set(1, 0, 0), rad(pitchSpin * dt))).normalize()
      } else {
        // A and D roll the ship about its nose
        if (rolling) goalHeading.multiply(turn.setFromAxisAngle(turnAxis.set(0, 0, 1), rad(rolling * ROLL_RATE * dt)))
        // The touch stick turns it for as long as it is held over: the further, the faster
        if (stickX) goalHeading.multiply(turn.setFromAxisAngle(turnAxis.set(0, 1, 0), rad(-stickX * STICK_TURN_RATE * dt)))
        if (stickY) goalHeading.multiply(turn.setFromAxisAngle(turnAxis.set(1, 0, 0), rad(stickY * STICK_TURN_RATE * dt)))
        goalHeading.normalize()
      }
      heading.slerp(goalHeading, 1 - Math.exp(-dt / (drift > 0 ? DRIFT_STEER_EASE : STEER_EASE)))
    }

    let frame = 0
    let last = performance.now()
    let lastReport = 0
    let reported = ''
    let lastCounts = ''

    const draw = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now

      // ---- leaving and coming home ----
      const wanted = live.current.flying
      if (wanted && mode === 'earth') {
        mode = 'flying'
        position.set(0, 0, 0)
        velocity.set(0, 0, 0)
        heading.setFromRotationMatrix(lookMatrix.lookAt(ORIGIN, dir, camera.up)) // facing the way the view was
        goalHeading.copy(heading)
        view.copy(heading)
        viewLoose = false
        throttle = 0
        braking = false
        boost = lesser = charge = 0
        ultraWanted = boostHeld = megaHeld = ultraHeld = false
        drift = sling = nosing = stickX = stickY = 0
        slewing = false
        earthFov = goalFov
        goalFov = FLIGHT_FOV
      } else if (!wanted && mode === 'flying') {
        mode = 'returning'
        drift = sling = 0
        returned = 0
        rolling = 0
        if (steering()) document.exitPointerLock()
        leftFrom.copy(position)
        leftFacing.copy(heading)
        // Home is looked at with north up again, so the ship rolls level on the way
        forward.set(0, 0, -1).applyQuaternion(heading)
        const facing = raDecOf(forward.toArray() as Vec3)
        setGoal(facing.ra, facing.dec)
        dir.copy(goalDir)
        homeFacing.setFromRotationMatrix(lookMatrix.lookAt(ORIGIN, dir, camera.up))
        goalFov = earthFov
      }

      if (mode === 'flying') {
        fly(dt)
      } else if (mode === 'returning') {
        returned += dt
        const done = smoother(Math.min(1, returned / (still ? 0.01 : RETURN_SECONDS)))
        position.copy(leftFrom).multiplyScalar(1 - done)
        heading.copy(leftFacing).slerp(homeFacing, done)
        velocity.set(0, 0, 0)
        if (done >= 1) {
          mode = 'earth'
          position.set(0, 0, 0)
          live.current.onHome()
        }
      } else {
        // Turn towards the goal along the shortest way round
        const angle = dir.angleTo(goalDir)
        if (angle > 1e-7) {
          let step: number
          if (slewing) {
            slewSpeed = Math.min(slewSpeed + SLEW_ACCEL * dt, SLEW_SPEED, angle / SLEW_EASE + rad(0.5))
            step = Math.min(angle, slewSpeed * dt)
          } else {
            step = angle * (1 - Math.exp(-dt / LOOK_EASE))
          }
          axis.crossVectors(dir, goalDir)
          if (axis.lengthSq() < 1e-12) axis.set(0, 0, 1) // exactly opposite: any way round will do
          dir.applyAxisAngle(axis.normalize(), step).normalize()
        } else {
          slewing = false
        }
      }

      // Zoom in equal ratios, no faster than the cap
      const zoomStep = (Math.log(goalFov) - Math.log(fov)) * (1 - Math.exp(-dt / ZOOM_EASE))
      fov = Math.exp(Math.log(fov) + clamp(zoomStep, -ZOOM_RATE * dt, ZOOM_RATE * dt))

      camera.fov = bodyCamera.fov = verticalFov(fov, camera.aspect)
      camera.updateProjectionMatrix()
      bodyCamera.updateProjectionMatrix()
      camera.position.copy(position)
      if (mode === 'earth') camera.quaternion.setFromRotationMatrix(lookMatrix.lookAt(ORIGIN, dir, camera.up))
      else {
        if (mode !== 'flying' || !viewLoose) view.copy(heading)
        else if (drift <= 0) {
          // The drift is over: the camera swings back behind the ship
          view.slerp(heading, 1 - Math.exp(-dt / VIEW_RETURN))
          if (view.angleTo(heading) < 0.003) viewLoose = false
        }
        camera.quaternion.copy(view)
      }
      attitude.copy(camera.quaternion).invert().multiply(heading)
      camera.updateMatrixWorld()
      bodyCamera.quaternion.copy(camera.quaternion)

      // ---- ask what is near, for next frame ----
      const pixelsPerRadian = window.innerHeight / 2 / Math.tan(rad(camera.fov) / 2)
      if (mode !== 'earth' && stars && !scanning) {
        scanning = true
        const minAngle = BODY_MIN_PIXELS / pixelsPerRadian
        scanner.postMessage({ type: 'at', x: position.x, y: position.y, z: position.z, minAngle } satisfies ScanRequest)
      }

      // ---- nearby stars as solids, farthest first so nearer ones paint over them ----
      const drawn: { index: number; distance: number; radius: number; pixels: number; x: number; y: number }[] = []
      if (mode !== 'earth' && stars) {
        for (const index of nearby) {
          const { distance, radius } = starAt(index)
          const pixels = (radius / distance) * pixelsPerRadian
          if (distance > radius && pixels >= BODY_MIN_PIXELS * 0.5) drawn.push({ index, distance, radius, pixels, x: NaN, y: NaN })
        }
        drawn.sort((a, b) => b.distance - a.distance)
        drawn.forEach((body, slot) => {
          const { colour } = starAt(body.index) // also leaves the way to it in toStar
          // Each turns slowly about its own tilted axis, so the facets catch the eye
          axis.set(Math.sin(body.index), Math.cos(body.index * 1.7), Math.sin(body.index * 0.3)).normalize()
          spin.setFromAxisAngle(axis, now / 1000 / (12 + (body.index % 7) * 4))
          placing.compose(toStar, spin, scale.setScalar(body.radius))
          bodies.setMatrixAt(slot, placing)
          bodies.setColorAt(slot, tint.setRGB(...starTint(colour), THREE.SRGBColorSpace))
        })
        bodies.instanceMatrix.needsUpdate = true
        if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true
      }
      bodies.count = drawn.length

      // Colours come from the CSS theme, read each frame so a theme change crossfades with the page
      const bg = css('--bg')
      const ink = css('--ink')
      renderer.setClearColor(background.set(bg))
      uniforms.uInk.value.set(ink)
      uniforms.uFaintInk.value.set(css('--star-faint'))
      uniforms.uFloor.value = parseFloat(rootStyle.getPropertyValue('--star-floor')) || 0.3
      const gain = ZOOM_GAIN * Math.log2(HOME_FOV / fov)
      uniforms.uGain.value = gain
      uniforms.uTime.value = now / 1000
      bodyUniforms.uInk.value.set(ink)
      bodyUniforms.uBackground.value.set(bg)
      ship.colours(bg, ink)

      // How hard the ship is being turned, from how far its nose is behind where it is asked to point
      error.copy(heading).invert().multiply(goalHeading)
      const speed = velocity.length()
      // How hard the engine is working: the throttle up to 1, boost 2, mega 3, ultra 4, the slingshot 5; the jump home is a boost
      const thrust = mode === 'returning' ? 2 : mode !== 'flying' || drift > 0 ? 0 : sling > 0 ? 5 : boost ? boost + 1 : Math.abs(throttle) / THROTTLE_STEPS
      const gathering = mode === 'flying' && boost < 3 ? charge / ULTRA_CHARGE : 0
      const turning = drift > 0 ? 0 : -2 * error.y
      const climbing = drift > 0 ? 0 : 2 * error.x
      if (mode !== 'flying') attitude.identity()
      ship.update(dt, {
        shown: mode === 'flying',
        narrow: clamp((1 - camera.aspect) * 2, 0, 1),
        attitude,
        orbit: drift > 0,
        turn: turning,
        climb: climbing,
        roll: drift > 0 ? 0 : rolling,
        charge: gathering,
        thrust: throttle < 0 && !boost && sling <= 0 ? 0 : thrust, // no flame in reverse
      })
      sound.update(dt, { on: mode !== 'earth' && !live.current.muted, thrust, speed, charge: gathering })

      renderer.clear()
      renderer.render(scene, camera)
      if (drawn.length > 0) renderer.render(bodyScene, bodyCamera)
      if (ship.scene.visible) {
        renderer.clearDepth()
        renderer.render(ship.scene, ship.camera)
      }

      // ---- labels and satellites, as text over the stars ----
      const w = overlay.width
      const h = overlay.height
      ctx.clearRect(0, 0, w, h)
      // A point in space to overlay pixels; null if it is behind the camera or off screen
      const toScreen = (v: THREE.Vector3): { x: number; y: number } | null => {
        v.project(camera)
        if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return null
        return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h }
      }
      const labelInk = css('--text')
      const strongInk = css('--text-strong')
      // A plate of background colour behind a label about to be drawn from (left, y), so stars don't show through it
      const plate = (left: number, y: number, width: number) => {
        ctx.globalAlpha *= LABEL_PLATE_ALPHA
        ctx.fillStyle = bg
        ctx.fillRect(left - 4 * dpr, y - 9 * dpr, width + 8 * dpr, 18 * dpr)
        ctx.globalAlpha /= LABEL_PLATE_ALPHA
      }
      ctx.font = `${12 * dpr}px ui-monospace, 'JetBrains Mono', 'Fira Code', Menlo, monospace`
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      ctx.lineWidth = dpr
      const t = now / 1000
      const away = mode !== 'earth'

      // Names. From Earth: the bright-table stars, with diffraction spikes, as a telescope shows
      // a star too bright for it. In flight: whichever named stars look bright from where the ship
      // is, the nearest star if it has a name, and always the Sun.
      let brightInView = 0
      ctx.strokeStyle = ink
      // Dead ahead: four ticks where the ship's nose points. That is the middle of the screen,
      // until a drift turns the ship and the camera apart.
      if (mode === 'flying') {
        ctx.globalAlpha = 0.55
        const focal = h / 2 / Math.tan(rad(camera.fov) / 2)
        scratch.set(0, 0, -1).applyQuaternion(attitude)
        if (scratch.z < 0) {
          const x = w / 2 + (scratch.x / -scratch.z) * focal
          const y = h / 2 - (scratch.y / -scratch.z) * focal
          ctx.beginPath()
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            ctx.moveTo(x + dx * 7 * dpr, y + dy * 7 * dpr)
            ctx.lineTo(x + dx * 13 * dpr, y + dy * 13 * dpr)
          }
          ctx.stroke()
          if (drift > 0) {
            ctx.fillStyle = ink
            ctx.fillText('nose', x + 18 * dpr, y)
          }
        }
        if (drift > 0 && speed > 0) {
          // Drifting, the nose and the course part ways: a ring marks where the ship is still going
          scratch.copy(velocity).applyQuaternion(error.copy(view).invert())
          if (scratch.z < 0) {
            const x = w / 2 + (scratch.x / -scratch.z) * focal
            const y = h / 2 - (scratch.y / -scratch.z) * focal
            ctx.beginPath()
            ctx.arc(x, y, 8 * dpr, 0, Math.PI * 2)
            ctx.stroke()
            ctx.fillStyle = ink
            ctx.fillText('course', x + 13 * dpr, y)
          }
        }
        ctx.globalAlpha = 1
      }
      const label = (name: string, index: number, fromEarth: Vec3 | null, always: boolean) => {
        let mag: number
        let solid = 0 // its radius in pixels, when it is drawn as a solid
        if (stars && index >= 0) {
          const { distance, radius, absMag } = starAt(index)
          if (distance < radius) return
          mag = absMag + 5 * Math.log10(distance) - 5
          solid = (radius / distance) * pixelsPerRadian * dpr
          scratch.copy(toStar).add(position)
        } else if (fromEarth && !away) {
          mag = 0
          scratch.set(...fromEarth)
        } else return
        if (!always && !(away && (mag < LABEL_MAG || index === nearest))) return
        const at = toScreen(scratch)
        if (!at) return
        const distance = toStar.length()
        if (drawn.some((b) => b.index !== index && b.distance < distance && Math.hypot(b.x - at.x, b.y - at.y) < b.pixels * dpr)) return
        brightInView++
        const r = Math.max(radiusFor(mag - gain) * dpr, solid)
        if (solid < 3 * dpr) {
          const reach = r * 4.5 * (1 + 0.3 * Math.sin(t * 1.1 + index))
          ctx.globalAlpha = 0.45
          ctx.beginPath()
          ctx.moveTo(at.x - reach, at.y)
          ctx.lineTo(at.x + reach, at.y)
          ctx.moveTo(at.x, at.y - reach)
          ctx.lineTo(at.x, at.y + reach)
          ctx.stroke()
          ctx.globalAlpha = 1
        }
        const offset = r * Math.SQRT1_2 + 8 * dpr
        plate(at.x + offset, at.y + offset, ctx.measureText(name).width)
        ctx.fillStyle = labelInk
        ctx.fillText(name, at.x + offset, at.y + offset)
      }
      // Where each solid is on the overlay, so a name behind one is not written across it
      for (const body of drawn) {
        starAt(body.index)
        const at = toScreen(scratch.copy(toStar).add(position))
        body.x = at ? at.x : NaN
        body.y = at ? at.y : NaN
      }
      for (const star of live.current.named) {
        label(star.name, stars ? star.index : -1, stars ? null : unit(star.ra, star.dec), !away && star.bright === true)
      }
      if (away && sunIndex >= 0) label('Sol', sunIndex, null, true)

      // What the nose is pointed at: the named star whose widened disc the nose falls inside
      // (the one it is deepest into, if several), ringed a little outside its edge
      target = null
      if (mode === 'flying' && stars) {
        forward.set(0, 0, -1).applyQuaternion(heading)
        let best = Infinity
        let ring = 0
        const consider = (name: string, index: number) => {
          const { distance, radius } = starAt(index)
          if (distance <= radius) return
          const size = Math.asin(radius / distance) // the star's radius on the sky
          const reach = size * TARGET_MARGIN + rad(TARGET_ALLOWANCE)
          const off = forward.angleTo(toStar) / reach // 0 dead centre .. 1 at the edge of the hit
          if (off >= 1 || off >= best) return
          best = off
          ring = reach
          target = { name, distance: distance - radius }
          aim.copy(toStar)
        }
        for (const star of live.current.named) consider(star.name, star.index)
        if (sunIndex >= 0) consider('Sol', sunIndex)
        const at = target ? toScreen(scratch.copy(aim).add(position)) : null
        if (at) {
          ctx.globalAlpha = 0.22 // a hint, not a marker: the readout names the star
          ctx.setLineDash([2 * dpr, 7 * dpr])
          ctx.beginPath()
          ctx.arc(at.x, at.y, Math.max(ring * pixelsPerRadian * dpr, 14 * dpr), 0, Math.PI * 2)
          ctx.stroke()
          ctx.setLineDash([])
          ctx.globalAlpha = 1
        }
      }

      // Satellites: text glyphs moving along their tracks, with a wake of dashes (dots would pass
      // for stars). They belong to Earth: once the ship leaves they hang in a shell around home,
      // and fade as it falls behind.
      let satellitesInView = 0
      const sats = live.current.satellites
      const fromHome = position.length()
      const fade = 1 - clamp((fromHome - SATELLITES_FADE_FROM) / (SATELLITES_GONE - SATELLITES_FADE_FROM), 0, 1)
      if (sats && fade > 0) {
        const sample = (Date.now() - sats.start) / sats.stepMs
        const clear = 16 * dpr // the wake starts this far behind the glyph, so slow satellites have none
        ctx.textAlign = 'center'
        ctx.strokeStyle = labelInk
        ctx.setLineDash([3 * dpr, 5 * dpr])
        for (const track of sats.tracks) {
          const here = along(track, sample, scratch)
          const at = here && toScreen(here.multiplyScalar(SATELLITE_SHELL))
          if (!at) continue
          satellitesInView++

          ctx.globalAlpha = 0.8 * fade
          ctx.beginPath()
          let drawing = false
          for (let k = 1; k <= WAKE_POINTS; k++) {
            const behind = along(track, sample - k * WAKE_SPACING, wake)
            if (!behind) break
            const b = toScreen(behind.multiplyScalar(SATELLITE_SHELL))
            if (!b) break
            if (Math.hypot(b.x - at.x, b.y - at.y) < clear) continue
            if (drawing) ctx.lineTo(b.x, b.y)
            else ctx.moveTo(b.x, b.y)
            drawing = true
          }
          ctx.stroke()

          ctx.globalAlpha = fade
          ctx.fillStyle = strongInk
          if (track.label === undefined) {
            ctx.fillText('x', at.x, at.y)
            continue
          }
          const glyphHalf = ctx.measureText('=o=').width / 2
          plate(at.x - glyphHalf, at.y, glyphHalf + 18 * dpr + ctx.measureText(track.label).width)
          ctx.fillStyle = strongInk
          ctx.fillText('=o=', at.x, at.y)
          ctx.fillStyle = labelInk
          ctx.textAlign = 'left'
          ctx.fillText(track.label, at.x + 18 * dpr, at.y)
          ctx.textAlign = 'center'
        }
        ctx.setLineDash([])
        ctx.globalAlpha = 1
      }

      // Tell the page what it needs for its text, a few times a second and only when it changes
      if (now - lastReport > REPORT_MS) {
        lastReport = now
        if (mode === 'earth') {
          const { ra, dec } = raDecOf(dir.toArray() as Vec3)
          const look = `${ra.toFixed(2)} ${dec.toFixed(2)} ${fov.toFixed(2)}`
          if (look !== reported) {
            reported = look
            live.current.onLook({ ra, dec, fov })
          }
          const counts = `${brightInView} ${satellitesInView}`
          if (counts !== lastCounts) {
            lastCounts = counts
            live.current.onCounts({ bright: brightInView, satellites: satellitesInView })
          }
        } else {
          let near: Telemetry['near'] = null
          if (stars && nearest >= 0) {
            const { distance, radius } = starAt(nearest)
            const name = nearest === sunIndex ? 'Sol' : (live.current.named.find((s) => s.index === nearest)?.name ?? null)
            near = { name, distance: Math.max(0, distance - radius) }
          }
          // Where home is, as seen from the ship's nose
          scratch.copy(position).negate().applyQuaternion(error.copy(heading).invert())
          const home =
            fromHome > 1e-9
              ? { yaw: deg(Math.atan2(scratch.x, -scratch.z)), pitch: deg(Math.atan2(scratch.y, Math.hypot(scratch.x, scratch.z))) }
              : null
          live.current.onFlight({ returning: mode === 'returning', fromHome, speed, throttle, braking, boost, charge: mode === 'flying' && boost < 3 ? charge / ULTRA_CHARGE : 0, drift: drift / DRIFT_SECONDS, sling: mode === 'flying' && sling > 0, steering: steering(), near, target, home })
        }
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)

    return () => {
      abort.abort()
      scanner.terminate()
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      document.removeEventListener('mousemove', onMouseMove)
      canvas.removeEventListener('contextmenu', onMenu)
      window.removeEventListener('pointerup', onRelease)
      window.removeEventListener('touchend', onRelease)
      if (steering()) document.exitPointerLock()
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('wheel', onWheel)
      geometry.dispose()
      material.dispose()
      bodyShape.dispose()
      bodyMaterial.dispose()
      bodies.dispose()
      ship.dispose()
      sound.dispose()
      renderer.dispose()
    }
  }, [])

  return (
    <>
      <canvas ref={starsRef} className="stars" />
      <canvas ref={overlayRef} className="overlay" />
    </>
  )
}
