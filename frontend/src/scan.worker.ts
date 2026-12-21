// Finds what is near the ship, off the main thread: every frame the page asks "what is
// around this point?", and going through every star to answer would otherwise cost the
// renderer a slice of each frame.
import { BODY_SCALE, FAR_LIMIT, MAX_BODIES, RECORD_FLOATS, type ScanReply, type ScanRequest } from './flight'
import { starRadius } from './astro'

let records: Float32Array | null = null
let radii = new Float32Array(0) // parsecs, as drawn; 0 for stars with no known distance

const post = (reply: ScanReply) => (self as unknown as { postMessage(message: ScanReply): void }).postMessage(reply)

self.onmessage = (event: MessageEvent<ScanRequest>) => {
  const request = event.data
  if (request.type === 'load') {
    records = request.records
    const count = records.length / RECORD_FLOATS
    radii = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const o = i * RECORD_FLOATS
      const fromSun = Math.hypot(records[o], records[o + 1], records[o + 2])
      // Stars with no measured distance sit on a far backdrop; they are scenery, not places
      radii[i] = fromSun >= FAR_LIMIT ? 0 : starRadius(records[o + 3], records[o + 4]) * BODY_SCALE
    }
    return
  }
  if (!records) return

  const { x, y, z, minAngle } = request
  let nearest = -1
  let nearestSurface = Infinity
  const found: number[] = []
  const angles: number[] = []
  for (let i = 0, o = 0; i < radii.length; i++, o += RECORD_FLOATS) {
    const radius = radii[i]
    if (radius === 0) continue
    const dx = records[o] - x
    const dy = records[o + 1] - y
    const dz = records[o + 2] - z
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (distance - radius < nearestSurface) {
      nearestSurface = distance - radius
      nearest = i
    }
    // Big enough on screen to be drawn as a body and not a point
    if (radius > distance * minAngle) {
      found.push(i)
      angles.push(radius / distance)
    }
  }
  // Too many (deep in a cluster, say): keep the ones that look biggest
  let bodies = found
  if (found.length > MAX_BODIES) {
    const order = found.map((_, k) => k).sort((a, b) => angles[b] - angles[a])
    bodies = order.slice(0, MAX_BODIES).map((k) => found[k])
  }
  post({ nearest, bodies: Int32Array.from(bodies) })
}
