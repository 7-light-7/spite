import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import * as THREE from 'three'
import { type Look, type Vec3, clamp, rad, raDecOf, radiusFor, unit, verticalFov } from './astro'

// A star with a name, from GET /sky/named; the bright-table ones are labelled
export interface NamedStar {
  ra: number
  dec: number
  mag: number
  name: string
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
}

interface Props {
  ref: Ref<SkyHandle>
  initial: Look
  named: NamedStar[]
  satellites: Satellites | null
  onLook: (look: Look) => void // the view as it is now, a few times a second while it changes
  onProgress: (loaded: number, total: number) => void // stars arrived so far
  onError: (message: string) => void
  onCounts: (counts: { bright: number; satellites: number }) => void // what is on screen
  onTouched: () => void // the visitor has dragged or zoomed
}

// One star of GET /sky: x, y, z (parsecs), absolute magnitude, colour; float32 each
const RECORD_FLOATS = 5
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
const POLE_LIMIT = 88 // degrees of declination; north stays up, so the view can't pass over a pole

const LABEL_PLATE_ALPHA = 0.7 // how opaque the backing behind a label is
const WAKE_POINTS = 10 // points along each satellite's wake
const WAKE_SPACING = 0.5 // samples between them: the wake is where it was over the last ten seconds
const REPORT_MS = 250

// Stars are points sized by how bright they look from where the camera is, so the same
// shader serves the sky from Earth and, later, the view from anywhere else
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
    float parsecs = max(length(fromCamera.xyz), 1e-4);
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

export default function Sky({ ref, ...props }: Props) {
  const starsRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  // The draw loop reads the latest props through this, so new ones never restart it
  const live = useRef(props)
  useEffect(() => {
    live.current = props
  })
  const goToRef = useRef<SkyHandle['goTo']>(() => {})
  useImperativeHandle(ref, () => ({ goTo: (ra, dec) => goToRef.current(ra, dec) }), [])

  useEffect(() => {
    const canvas = starsRef.current
    const overlay = overlayRef.current
    const ctx = overlay?.getContext('2d')
    if (!canvas || !overlay || !ctx) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    } catch {
      live.current.onError('this browser has no WebGL')
      return
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    renderer.setPixelRatio(dpr)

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

    // ---- the stars arrive as a stream, brightest first, and are drawn as they come ----
    const abort = new AbortController()
    let records: THREE.InterleavedBuffer | null = null
    const loadStars = async () => {
      const response = await fetch('/api/sky', { signal: abort.signal })
      if (!response.ok || !response.body) throw new Error(`${response.status} ${response.statusText}`)
      const total = Number(response.headers.get('X-Star-Count'))
      if (!Number.isInteger(total) || total <= 0) throw new Error('the sky came without a star count')

      const bytes = new Uint8Array(total * RECORD_BYTES)
      records = new THREE.InterleavedBuffer(new Float32Array(bytes.buffer), RECORD_FLOATS)
      geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(records, 3, 0))
      geometry.setAttribute('absMag', new THREE.InterleavedBufferAttribute(records, 1, 3))
      const seeds = new Float32Array(total)
      for (let i = 0; i < total; i++) seeds[i] = Math.random()
      geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 1))

      const reader = response.body.getReader()
      let received = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes.set(value.subarray(0, bytes.length - received), received)
        received = Math.min(received + value.length, bytes.length)
        const loaded = Math.floor(received / RECORD_BYTES)
        records.needsUpdate = true
        geometry.setDrawRange(0, loaded)
        live.current.onProgress(loaded, total)
      }
      if (received < bytes.length) throw new Error('the sky stopped arriving part way')
    }
    loadStars().catch((error: unknown) => {
      if (!abort.signal.aborted) live.current.onError(error instanceof Error ? error.message : String(error))
    })

    // ---- where the camera points: it eases towards a goal that input moves ----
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
    goToRef.current = (ra, dec) => {
      setGoal(ra, dec)
      if (still) dir.copy(goalDir) // no sweeping across the sky for those who asked for less motion
      slewing = true
      slewSpeed = 0
    }

    const resize = () => {
      const width = window.innerWidth
      const height = window.innerHeight
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      overlay.width = width * dpr
      overlay.height = height * dpr
    }
    resize()
    window.addEventListener('resize', resize)

    // ---- input: drag to look, wheel or pinch to zoom ----
    const pointers = new Map<number, { x: number; y: number }>()
    let pinchDistance = 0
    const touched = () => live.current.onTouched()

    const onPointerDown = (event: PointerEvent) => {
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

      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        const distance = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinchDistance > 0 && distance > 0) goalFov = clamp((goalFov * pinchDistance) / distance, MIN_FOV, MAX_FOV)
        pinchDistance = distance
        touched()
        return
      }

      // The sky follows the pointer: a pixel is this many degrees at the current zoom
      const degreesPerPixel = verticalFov(fov, camera.aspect) / window.innerHeight
      const goal = raDecOf(goalDir.toArray() as Vec3)
      const dec = clamp(goal.dec + (event.clientY - previous.y) * degreesPerPixel, -POLE_LIMIT, POLE_LIMIT)
      // East is to the left when looking up, so dragging right brings up higher right ascensions
      const ra = goal.ra + ((event.clientX - previous.x) * degreesPerPixel) / Math.max(Math.cos(rad(dec)), 0.05)
      setGoal(ra, dec)
      slewing = false
      touched()
    }
    const onPointerUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId)
      pinchDistance = 0
      if (pointers.size === 0) canvas.style.cursor = 'grab'
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY
      goalFov = clamp(goalFov * Math.exp(pixels * 0.0015), MIN_FOV, MAX_FOV)
      touched()
    }
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })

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
    const lookTarget = new THREE.Vector3()

    let frame = 0
    let last = performance.now()
    let lastReport = 0
    let reported = ''
    let lastCounts = ''

    const draw = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now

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

      // Zoom in equal ratios, no faster than the cap
      const wanted = (Math.log(goalFov) - Math.log(fov)) * (1 - Math.exp(-dt / ZOOM_EASE))
      fov = Math.exp(Math.log(fov) + clamp(wanted, -ZOOM_RATE * dt, ZOOM_RATE * dt))

      camera.fov = verticalFov(fov, camera.aspect)
      camera.updateProjectionMatrix()
      camera.lookAt(lookTarget.copy(camera.position).add(dir))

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
      renderer.render(scene, camera)

      // ---- labels and satellites, as text over the stars ----
      const w = overlay.width
      const h = overlay.height
      ctx.clearRect(0, 0, w, h)
      // A direction on the sky to overlay pixels; null if it is behind the camera or off screen
      const toScreen = (v: THREE.Vector3): { x: number; y: number } | null => {
        v.add(camera.position).project(camera)
        if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return null
        return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h }
      }
      const labelInk = css('--text')
      const strongInk = css('--text-strong')
      // A plate of background colour behind a label about to be drawn from (left, y), so stars don't show through it
      const plate = (left: number, y: number, width: number) => {
        ctx.globalAlpha = LABEL_PLATE_ALPHA
        ctx.fillStyle = bg
        ctx.fillRect(left - 4 * dpr, y - 9 * dpr, width + 8 * dpr, 18 * dpr)
        ctx.globalAlpha = 1
      }
      ctx.font = `${12 * dpr}px ui-monospace, 'JetBrains Mono', 'Fira Code', Menlo, monospace`
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      ctx.lineWidth = dpr
      const t = now / 1000

      // The bright-table stars: diffraction spikes, as a telescope shows a star too bright for it, and a name
      let brightInView = 0
      ctx.strokeStyle = ink
      for (const star of live.current.named) {
        if (!star.bright) continue
        const at = toScreen(scratch.set(...unit(star.ra, star.dec)))
        if (!at) continue
        brightInView++
        const r = radiusFor(star.mag - gain) * dpr
        const reach = r * 4.5 * (1 + 0.3 * Math.sin(t * 1.1 + star.ra))
        ctx.globalAlpha = 0.45
        ctx.beginPath()
        ctx.moveTo(at.x - reach, at.y)
        ctx.lineTo(at.x + reach, at.y)
        ctx.moveTo(at.x, at.y - reach)
        ctx.lineTo(at.x, at.y + reach)
        ctx.stroke()
        ctx.globalAlpha = 1
        plate(at.x + r + 8 * dpr, at.y + r + 8 * dpr, ctx.measureText(star.name).width)
        ctx.fillStyle = labelInk
        ctx.fillText(star.name, at.x + r + 8 * dpr, at.y + r + 8 * dpr)
      }

      // Satellites: text glyphs moving along their tracks, with a wake of dashes (dots would pass for stars)
      let satellitesInView = 0
      const sats = live.current.satellites
      if (sats) {
        const sample = (Date.now() - sats.start) / sats.stepMs
        const clear = 16 * dpr // the wake starts this far behind the glyph, so slow satellites have none
        ctx.textAlign = 'center'
        ctx.strokeStyle = labelInk
        ctx.setLineDash([3 * dpr, 5 * dpr])
        for (const track of sats.tracks) {
          const here = along(track, sample, scratch)
          const at = here && toScreen(here)
          if (!at) continue
          satellitesInView++

          ctx.globalAlpha = 0.8
          ctx.beginPath()
          let drawing = false
          for (let k = 1; k <= WAKE_POINTS; k++) {
            const behind = along(track, sample - k * WAKE_SPACING, wake)
            if (!behind) break
            const b = toScreen(behind)
            if (!b) break
            if (Math.hypot(b.x - at.x, b.y - at.y) < clear) continue
            if (drawing) ctx.lineTo(b.x, b.y)
            else ctx.moveTo(b.x, b.y)
            drawing = true
          }
          ctx.stroke()

          ctx.globalAlpha = 1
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
      }

      // Tell the page what it needs for its text, a few times a second and only when it changes
      if (now - lastReport > REPORT_MS) {
        lastReport = now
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
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)

    return () => {
      abort.abort()
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('wheel', onWheel)
      geometry.dispose()
      material.dispose()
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
