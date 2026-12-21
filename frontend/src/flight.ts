// Numbers that set how flying feels, and the low-poly ship. Everything here is a first
// guess meant to be tuned.
import * as THREE from 'three'

export const RECORD_FLOATS = 5 // one star of GET /sky: x, y, z (parsecs), absolute magnitude, colour

// ---- the world ----
export const WORLD_EDGE = 10_000 // parsecs from the Sun; the catalog's farthest stars
export const FAR_LIMIT = 9_990 // stars at or beyond this have no measured distance; see the backend
// Stars are drawn far bigger than life, or there would be nothing to see: the Sun's real
// radius is 0.00000002 parsecs. Their sizes relative to each other are kept.
export const BODY_SCALE = 0.0005 // parsecs drawn per solar radius
export const MAX_BODIES = 48 // stars drawn as solids at once
export const BODY_MIN_PIXELS = 1.5 // a star becomes a solid once its disc is this many pixels in radius

// ---- speed ----
export const BOOST_SPEED = WORLD_EDGE / 3600 // parsecs a second: an hour of boost to the edge of the world
export const FULL_SPEED = BOOST_SPEED / 5
export const MEGA_SPEED = BOOST_SPEED * 10 // the mega boost: six minutes to the edge
export const ULTRA_SPEED = MEGA_SPEED * 6 // the ultra mega boost: a minute to the edge
export const ULTRA_CHARGE = 1.4 // seconds Space is held, gathering power, before the ultra mega boost lets go
export const THROTTLE_STEPS = 4
export const REVERSE_STEPS = THROTTLE_STEPS // steps of throttle below zero: backwards as fast as forwards
export const REVERSE_BELOW = 0.1 // of full speed: the engine only goes into reverse once the ship is this slow
export const BRAKE_EASE = 1.2 // seconds; pulling the throttle back past zero while still moving brakes first
export const THRUST_EASE = 1.5 // seconds for the engine to bring the ship to the speed asked for
export const COAST_EASE = 9 // seconds over which a ship with the engine off loses most of its speed
// Near a star the ship is held to a speed in proportion to how far off the star's surface is,
// so a star is something you arrive at, not something that flickers past
export const APPROACH = 1.2 // of the distance to the surface, per second
export const DEPART = 3.6 // the same, when moving away
export const CREEP = 0.5 // star radii per second: the slowest the hold ever makes the ship
export const WIDE_PASS = 8 // star radii: a path that misses by more than about this is hardly held at all
export const STANDOFF = 3 // star radii from the centre: as close as the ship gets, with the whole star in view

// ---- the drift ----
// A right click cuts the engine and frees the ship from its course: it carries on the way it was
// going, losing way as any coasting ship does, while W A S D turn it any way round and the mouse
// becomes a camera circling it. A second right click fires it off wherever the nose now points.
export const DRIFT_SECONDS = 15 // how long a drift lasts before the engine simply picks up again
export const DRIFT_STEER = 2 // times the mouse's usual turn, for the camera circling the ship
export const VIEW_RETURN = 0.18 // seconds for the camera to swing back behind the ship afterwards
// Drifting, the ship's turning has momentum too: W A S D push its spin, and the spin carries on
export const DRIFT_SPIN_PUSH = 240 // degrees a second, gained per second a key is held
export const DRIFT_SPIN_MAX = 420 // degrees a second: the fastest it will tumble
export const DRIFT_SPIN_EASE = 4 // seconds over which a spin left alone dies away
export const DRIFT_STEER_EASE = 0.06 // seconds; the nose follows almost at once
export const SLING_GAIN = 3 // the slingshot out: this many times the speed the drift began at,
export const SLING_MAX = ULTRA_SPEED * 1.5 // up to this, and never less than a boost
export const SLING_SECONDS = 2 // how long the slingshot burns
export const SLING_EASE = 0.2 // seconds to reach its speed

// ---- the view ----
export const FLIGHT_FOV = 60 // degrees across the short edge while flying
export const STEER_EASE = 0.18 // seconds; how closely the ship's nose trails a drag
export const MOUSE_STEER = 0.07 // degrees of turn per pixel of mouse travel, while the mouse is the ship's
export const STICK_TURN_RATE = 80 // degrees a second with the touch stick pushed all the way over
export const ROLL_RATE = 70 // degrees a second, while A or D is held
export const RETURN_SECONDS = 5 // the jump home

// ---- what the nose is pointed at ----
// A named star counts as pointed at when the nose is within its disc, widened a little, plus a
// small allowance so that a far one, a mere dot, can still be picked out
export const TARGET_MARGIN = 1.35 // times the star's own radius on the sky
export const TARGET_ALLOWANCE = 1.5 // degrees added on top

// ---- satellites, which stay with Earth ----
export const SATELLITE_SHELL = 0.004 // parsecs from home that they are drawn at once the ship has left
export const SATELLITES_FADE_FROM = 0.008 // parsecs from home at which they start to fade
export const SATELLITES_GONE = 0.03 // and are gone

export type ScanRequest =
  | { type: 'load'; records: Float32Array }
  | { type: 'at'; x: number; y: number; z: number; minAngle: number }

export interface ScanReply {
  nearest: number // index of the star whose surface is closest, or -1
  bodies: Int32Array // indices of the stars big enough on screen to draw as solids
}

// What the page is told about the flight, a few times a second
export interface Telemetry {
  returning: boolean
  fromHome: number // parsecs
  speed: number // parsecs a second
  throttle: number // -REVERSE_STEPS..THROTTLE_STEPS; below zero is reverse
  braking: boolean // slowing down to go into reverse
  boost: number // 0 off, 1 boost, 2 mega boost, 3 ultra mega boost
  charge: number // 0..1 of the way to an ultra mega boost while it gathers; 0 otherwise
  drift: number // 0..1 of a drift still to run; 0 when not drifting
  sling: boolean // slingshotting out of a drift
  steering: boolean // the mouse is captured and steers the ship
  near: { name: string | null; distance: number } | null // the closest star, and how far off its surface is
  target: { name: string; distance: number } | null // the named star the nose is pointed at, and how far off its surface is
  home: { yaw: number; pitch: number } | null // where Earth is from the ship's nose, degrees; right and up positive
}

export interface ShipState {
  shown: boolean
  narrow: number // 0 on a wide screen .. 1 on a phone held upright, where the ship must be smaller and sit higher
  attitude: THREE.Quaternion // which way the ship faces as the camera sees it; no turn at all when the camera is behind it
  orbit: boolean // the camera is circling the ship, which then sits mid-screen
  turn: number // how hard the ship is being turned right, radians of error
  climb: number // and pitched up
  roll: number // 1 rolling left, -1 right
  charge: number // 0..1 while the ultra mega boost gathers
  thrust: number // 0 idle .. 1 full .. 2 boost .. 3 mega boost .. 4 ultra mega boost .. 5 the slingshot out of a drift
}

type Point = [number, number, number]

// The ship, drawn as the page draws everything else: in outline. It is built to read at a
// glance as pointing away from you: a long nose far ahead, a canopy, wings and two canted fins
// swept back, and at the tail, nearest the camera, two engine pods with their flames.
// It lives in a little scene of its own laid over the stars, seen from behind and a little above.
export function createShip() {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100)

  const faces: Point[] = []
  const tri = (a: Point, b: Point, c: Point) => faces.push(a, b, c)
  const quad = (a: Point, b: Point, c: Point, d: Point) => faces.push(a, b, c, a, c, d)

  // The fuselage: a diamond in cross-section, drawn out to a point at the nose (-z is forward)
  const nose: Point = [0, 0, -2.4]
  const mid: Point[] = [[0, 0.26, -0.6], [0.26, 0, -0.6], [0, -0.14, -0.6], [-0.26, 0, -0.6]]
  const tail: Point[] = [[0, 0.2, 0.95], [0.3, 0, 0.95], [0, -0.12, 0.95], [-0.3, 0, 0.95]]
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    tri(nose, mid[i], mid[j])
    quad(mid[i], tail[i], tail[j], mid[j])
  }
  quad(tail[0], tail[1], tail[2], tail[3])

  // The canopy, a low wedge on the nose
  const glassFront: Point = [0, 0.12, -1.6]
  const glassTop: Point = [0, 0.4, -0.95]
  const glassBack: Point = [0, 0.25, -0.45]
  const glassLeft: Point = [-0.13, 0.13, -0.75]
  const glassRight: Point = [0.13, 0.13, -0.75]
  tri(glassFront, glassLeft, glassTop)
  tri(glassFront, glassTop, glassRight)
  tri(glassLeft, glassBack, glassTop)
  tri(glassBack, glassRight, glassTop)

  const POD_X = 0.58
  const POD_Y = -0.03
  const POD_BACK = 1.15
  const NOZZLE = 0.17 // half the width of a pod's open end
  const WING_TIP: Point = [1.25, -0.06, 1.2]
  for (const side of [-1, 1]) {
    // A wing, swept back
    quad([side * 0.22, 0, -0.55], [side * 1.25, -0.06, 0.95], [side * WING_TIP[0], WING_TIP[1], WING_TIP[2]], [side * 0.3, 0, 0.8])
    // A fin, canted outwards
    tri([side * 0.18, 0.12, 0.15], [side * 0.5, 0.62, 1.05], [side * 0.24, 0.1, 0.9])
    // An engine pod, widening towards its open end
    const ring = (z: number, half: number): Point[] => [
      [side * POD_X - half, POD_Y + half, z],
      [side * POD_X + half, POD_Y + half, z],
      [side * POD_X + half, POD_Y - half, z],
      [side * POD_X - half, POD_Y - half, z],
    ]
    const front = ring(0.3, 0.1)
    const back = ring(POD_BACK, NOZZLE)
    for (let i = 0; i < 4; i++) quad(front[i], back[i], back[(i + 1) % 4], front[(i + 1) % 4])
    quad(front[0], front[1], front[2], front[3])
    quad(back[0], back[1], back[2], back[3])
  }

  const hull = new THREE.BufferGeometry()
  hull.setAttribute('position', new THREE.Float32BufferAttribute(faces.flat(), 3))
  // Only real creases are drawn, not the diagonals of faces that are nearly flat
  const edges = new THREE.EdgesGeometry(hull, 15)

  // Faces in the background colour hide the stars behind the ship; the edges are the drawing
  const skin = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
  const line = new THREE.LineBasicMaterial()
  const fire = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })

  // A flame is a four-sided spike out of a pod: an outline, and a solid core inside it.
  // Both are one unit long and are stretched by how hard the engine is working.
  const spike = (half: number, length: number): Point[] => {
    const base: Point[] = [[-half, half, 0], [half, half, 0], [half, -half, 0], [-half, -half, 0]]
    return base.flatMap((point, i) => [point, base[(i + 1) % 4], [0, 0, length] as Point])
  }
  const outerShape = new THREE.BufferGeometry()
  outerShape.setAttribute('position', new THREE.Float32BufferAttribute(spike(NOZZLE * 0.8, 1).flat(), 3))
  const outerEdges = new THREE.EdgesGeometry(outerShape, 1)
  const coreShape = new THREE.BufferGeometry()
  coreShape.setAttribute('position', new THREE.Float32BufferAttribute(spike(NOZZLE * 0.42, 0.55).flat(), 3))
  // The throat of each pod, a square inside its open end, lit while the engine runs
  const throatShape = new THREE.BufferGeometry()
  const t = NOZZLE * 0.55
  throatShape.setAttribute('position', new THREE.Float32BufferAttribute([-t, t, 0, t, t, 0, t, -t, 0, -t, t, 0, t, -t, 0, -t, -t, 0], 3))

  // Dashed streaks off the wingtips under boost, like the wakes the satellites leave
  const trailShape = new THREE.BufferGeometry()
  trailShape.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-WING_TIP[0], WING_TIP[1], WING_TIP[2], -WING_TIP[0], WING_TIP[1], WING_TIP[2] + 1, WING_TIP[0], WING_TIP[1], WING_TIP[2], WING_TIP[0], WING_TIP[1], WING_TIP[2] + 1], 3),
  )
  const dashes = new THREE.LineDashedMaterial({ dashSize: 0.1, gapSize: 0.1 })
  const trails = new THREE.LineSegments(trailShape, dashes)
  trails.computeLineDistances()

  const ship = new THREE.Group()
  ship.add(new THREE.Mesh(hull, skin), new THREE.LineSegments(edges, line), trails)
  const flames = [-1, 1].map((side) => {
    const flame = new THREE.Group()
    flame.add(new THREE.LineSegments(outerEdges, line), new THREE.Mesh(coreShape, fire))
    flame.position.set(side * POD_X, POD_Y, POD_BACK)
    const throat = new THREE.Mesh(throatShape, fire)
    throat.position.set(side * POD_X, POD_Y, POD_BACK + 0.002)
    ship.add(flame, throat)
    return { flame, throat }
  })
  const SCALE = 0.42
  ship.scale.setScalar(SCALE)
  scene.add(ship)

  const REST_Y = -1.25
  const ORBIT_Y = -0.1 // mid-screen, while the camera circles it
  const X_AXIS = new THREE.Vector3(1, 0, 0)
  const tilt = new THREE.Quaternion()
  const lean = new THREE.Quaternion()
  const leanAngles = new THREE.Euler()
  let circling = 0 // 0 chased from behind .. 1 circled
  const AWAY_Y = -3.6 // below the bottom of the screen
  const REST_Z = -7
  // The ship flies level, straight into the screen, so its nose aims at the reticle; the camera sits
  // above it, which is what shows its back. A touch of tilt keeps the nose from hiding behind the tail.
  const TILT = 0.2
  let y = AWAY_Y
  let roll = 0
  let yaw = 0
  let pitch = 0
  let flame = 0
  let surge = 0 // a kick of extra flame each time the engine is asked for more
  let lastThrust = 0
  let time = 0

  return {
    scene,
    camera,
    colours(background: string, ink: string) {
      skin.color.set(background)
      line.color.set(ink)
      fire.color.set(ink)
      dashes.color.set(ink)
    },
    update(dt: number, state: ShipState) {
      time += dt
      const ease = (seconds: number) => 1 - Math.exp(-dt / seconds)
      circling += ((state.orbit ? 1 : 0) - circling) * ease(0.3)
      const rest = REST_Y + 0.5 * state.narrow // clear of the touch controls
      ship.scale.setScalar(SCALE * (1 - 0.4 * state.narrow))
      y += ((state.shown ? rest + (ORBIT_Y - rest) * circling : AWAY_Y) - y) * ease(state.shown ? 0.3 : 0.5)
      // The ship leans into a turn and lifts its nose into a climb
      roll += (THREE.MathUtils.clamp(-state.turn * 3 + state.roll * 0.45, -0.9, 0.9) - roll) * ease(0.2)
      yaw += (THREE.MathUtils.clamp(-state.turn * 1.2, -0.4, 0.4) - yaw) * ease(0.2)
      pitch += (THREE.MathUtils.clamp(state.climb * 1.2, -0.35, 0.35) - pitch) * ease(0.2)
      flame += (state.thrust - flame) * ease(0.3)
      if (state.thrust > lastThrust) surge = Math.min(2, surge + (state.thrust - lastThrust) * 0.8)
      lastThrust = state.thrust
      surge *= Math.exp(-dt / 0.4)
      // Under boost the ship pulls ahead of the camera, lunging as the engines flare, and shakes a little
      const hard = Math.max(0, flame - 1)
      const shake = Math.max(0, flame - 2) * 0.012 + state.charge * 0.02
      ship.position.set(
        Math.sin(time * 47) * shake,
        y + Math.sin(time * 1.3) * 0.02 + Math.sin(time * 61) * shake,
        REST_Z + circling - hard * 0.35 - surge * 0.5 + state.charge * 0.9, // gathering power, it sinks back towards the camera
      )
      // The camera's slight look down on the ship, then the ship's own facing, then its lean into a turn
      tilt.setFromAxisAngle(X_AXIS, TILT * (1 - circling))
      lean.setFromEuler(leanAngles.set(pitch, yaw, roll))
      ship.quaternion.copy(tilt).multiply(state.attitude).multiply(lean)

      const flicker = 0.92 + 0.08 * Math.sin(time * 43) * Math.sin(time * 17)
      const length = (flame * 0.75 + surge * 0.9) * flicker
      const width = 0.75 + 0.1 * Math.min(flame, 3) + 0.3 * surge
      const lit = length > 0.02
      for (const each of flames) {
        each.flame.visible = each.throat.visible = lit
        each.flame.scale.set(width, width, Math.max(0.001, length))
      }
      trails.visible = hard > 0.15
      trails.scale.z = Math.max(0.001, hard * 1.6 * flicker)
      trails.position.z = WING_TIP[2] * (1 - trails.scale.z) // stretched from the wingtip, not from the ship's middle
      scene.visible = y > AWAY_Y + 0.05
    },
    dispose() {
      for (const shape of [hull, edges, outerShape, outerEdges, coreShape, throatShape, trailShape]) shape.dispose()
      for (const material of [skin, line, fire, dashes]) material.dispose()
    },
  }
}
