import { useEffect, useMemo, useRef, useState } from 'react'

// Shape of one star from GET /stars
interface Star {
  ra: number // right ascension, degrees
  dec: number // declination, degrees
  mag: number // apparent magnitude: smaller is brighter
  hip: number | null // Hipparcos id, when the star has one
  name?: string // IAU name, for the few hundred stars that have one
  bright?: boolean // one of the stars too bright for Gaia's normal pipeline, from its bright-star table
}

interface SkyResponse {
  pixel: number // which of the sky's order-1 tiles this is
  tiles: number // how many there are
  center: { ra: number; dec: number } // where the view points
  stars: Star[]
}

// Shape of GET /satellites: each satellite's path across the sky, sampled every `step` seconds
interface SatellitesResponse {
  step: number // seconds between samples
  past: number // how many samples come before the moment the response was made
  satellites: {
    name: string
    group: string // CelesTrak group: stations, visual, science, weather, gps-ops, starlink
    path: [number, number][] // [ra, dec] in degrees
  }[]
}

// Shape of GET /place: the name of the spot on Earth beneath the view centre
interface Place {
  name: string | null
  kind: 'land' | 'sea' | null
}

// One satellite's path, projected onto the view plane
interface Track {
  label?: string // the Starlink swarm goes unlabelled
  xs: number[]
  ys: number[]
}

interface Satellites {
  start: number // this clock's time (ms) at sample 0
  stepMs: number
  tracks: Track[]
}

// A star projected onto the view plane, with its own twinkle rhythm
interface PlacedStar {
  x: number // projected units, east negative (sky is seen from inside)
  y: number // projected units, north positive
  radius: number
  brightness: number // 0 (faintest) .. 1 (brightest); the theme decides what opacity that maps to
  phase: number
  speed: number
  label?: string // only the bright-table stars are labelled
}

interface View {
  pixel: number
  tiles: number
  center: { ra: number; dec: number }
  stars: PlacedStar[]
}

// The scale is fixed: ~42 degrees of sky (one tile's width) across 92% of the short screen edge.
// A bigger screen shows more sky around the same centre, not a zoomed one.
const FIELD_HALF_SPAN = 2 * Math.tan(((42 / 2) * Math.PI) / 360) // stereographic units
const FIELD_FILL = 0.92
const BRIGHTEST_MAG = 2
const FAINTEST_MAG = 10
const FAINT_RADIUS = 1 // dots smaller than this are drawn in the theme's faint-star colour
const LABEL_PLATE_ALPHA = 0.7 // how opaque the backing behind a label on the canvas is
const SATELLITE_POLL_MS = 30_000
const PLACE_POLL_MS = 60_000
const SPINNER = ['|', '/', '-', '\\']
const TYPE_MS = 40 // per character typed; the spinner turns at half that rate
const WAKE_POINTS = 10 // points along each satellite's wake
const WAKE_SPACING = 0.5 // samples between them: the wake is where it was over the last ten seconds
const LARGEST_RADIUS = 6.5 // Sirius would otherwise be a 13px disc; the spikes carry the rest
const MAX_RADIUS = 60

const rad = (deg: number) => (deg * Math.PI) / 180

function radiusFor(mag: number): number {
  // Each magnitude step is ~2.5x dimmer; shrink the dot gently with that
  return Math.min(LARGEST_RADIUS, Math.max(0.35, 3.2 * Math.pow(10, -0.18 * (mag - BRIGHTEST_MAG))))
}

function brightnessFor(mag: number): number {
  return Math.min(1, Math.max(0, (FAINTEST_MAG - mag) / (FAINTEST_MAG - BRIGHTEST_MAG)))
}

// Pixels per projected unit for a given screen
function scaleFor(width: number, height: number): number {
  return (FIELD_FILL * Math.min(width, height)) / (2 * FIELD_HALF_SPAN)
}

// How many degrees of sky around the centre are needed to reach the screen corners
function radiusToCover(width: number, height: number): number {
  const halfDiagonal = Math.hypot(width, height) / 2 / scaleFor(width, height)
  const degrees = (2 * Math.atan(halfDiagonal / 2) * 180) / Math.PI
  return Math.min(MAX_RADIUS, Math.ceil((degrees + 1) / 10) * 10) // coarse steps: each is a separate fetch
}

// Stereographic projection about the view centre: angles near the centre map 1:1 (in radians)
function projector(center: { ra: number; dec: number }): (ra: number, dec: number) => { x: number; y: number } {
  const dec0 = rad(center.dec)
  const sinDec0 = Math.sin(dec0)
  const cosDec0 = Math.cos(dec0)

  return (ra, decDeg) => {
    const dec = rad(decDeg)
    const dRa = rad(ra - center.ra)
    const sinDec = Math.sin(dec)
    const cosDec = Math.cos(dec)
    const k = 2 / (1 + sinDec0 * sinDec + cosDec0 * cosDec * Math.cos(dRa))
    return {
      x: -k * cosDec * Math.sin(dRa), // east is to the left when looking up
      y: k * (cosDec0 * sinDec - sinDec0 * cosDec * Math.cos(dRa)),
    }
  }
}

function place(stars: Star[], center: { ra: number; dec: number }): PlacedStar[] {
  const project = projector(center)
  const placed = stars.map((s) => {
    return {
      ...project(s.ra, s.dec),
      radius: radiusFor(s.mag),
      brightness: brightnessFor(s.mag),
      phase: Math.random() * Math.PI * 2,
      speed: 0.6 + Math.random() * 1.2, // radians per second
      label: s.bright ? s.name : undefined,
    }
  })
  // Brightest first, so the renderer switches colour once rather than per star
  return placed.sort((a, b) => b.radius - a.radius)
}

function placeSatellites(data: SatellitesResponse, center: { ra: number; dec: number }): Satellites {
  const project = projector(center)
  const stepMs = data.step * 1000
  return {
    // The response describes "now" as the server saw it; pin that to this clock on arrival,
    // so the two clocks never need to agree
    start: Date.now() - data.past * stepMs,
    stepMs,
    tracks: data.satellites.map((s) => {
      const points = s.path.map(([ra, dec]) => project(ra, dec))
      return {
        label: s.group === 'starlink' ? undefined : s.name.toLowerCase().replace(/\s+/g, ' '),
        xs: points.map((p) => p.x),
        ys: points.map((p) => p.y),
      }
    }),
  }
}

// Where a satellite is `sample` samples into its track (fractional), or null once the track runs out
function along(track: Track, sample: number): { x: number; y: number } | null {
  if (sample < 0 || sample > track.xs.length - 1) return null
  const i = Math.min(Math.floor(sample), track.xs.length - 2)
  const f = sample - i
  return {
    x: track.xs[i] + (track.xs[i + 1] - track.xs[i]) * f,
    y: track.ys[i] + (track.ys[i + 1] - track.ys[i]) * f,
  }
}

function Sky({ stars, satellites }: { stars: PlacedStar[]; satellites: Satellites | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // Read through a ref, so a fresh poll doesn't restart the draw loop
  const satellitesRef = useRef(satellites)
  useEffect(() => {
    satellitesRef.current = satellites
  }, [satellites])
  const labelled = useMemo(() => stars.filter((s) => s.label !== undefined), [stars])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let frame = 0
    const dpr = window.devicePixelRatio || 1

    const resize = () => {
      canvas.width = window.innerWidth * dpr
      canvas.height = window.innerHeight * dpr
      canvas.style.width = `${window.innerWidth}px`
      canvas.style.height = `${window.innerHeight}px`
    }
    resize()
    window.addEventListener('resize', resize)

    const rootStyle = getComputedStyle(document.documentElement)

    const draw = (now: number) => {
      const t = now / 1000
      const w = canvas.width
      const h = canvas.height
      const scale = scaleFor(w, h)
      const cx = w / 2
      const cy = h / 2

      // Colours come from the CSS theme, read each frame so a theme change crossfades with the page
      const ink = rootStyle.getPropertyValue('--ink')
      const faintInk = rootStyle.getPropertyValue('--star-faint')
      const floor = parseFloat(rootStyle.getPropertyValue('--star-floor')) || 0.3
      const bg = rootStyle.getPropertyValue('--bg')
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = ink
      let onFaint = false

      for (const s of stars) {
        const x = cx + s.x * scale
        const y = cy - s.y * scale
        if (x < -8 || x > w + 8 || y < -8 || y > h + 8) continue

        if (!onFaint && s.radius < FAINT_RADIUS) {
          ctx.fillStyle = faintInk // stars are sorted bright-first, so this happens once
          onFaint = true
        }

        // Two overlaid sine waves so the flicker doesn't look metronomic
        const twinkle =
          1 + 0.3 * (0.6 * Math.sin(t * s.speed + s.phase) + 0.4 * Math.sin(t * s.speed * 2.7 + s.phase * 1.3))
        const r = s.radius * dpr * twinkle
        ctx.globalAlpha = Math.min(1, (floor + (1 - floor) * s.brightness) * twinkle)

        if (r < 0.7) {
          // Sub-pixel stars: a square is indistinguishable and far cheaper than an arc
          ctx.fillRect(x - r, y - r, r * 2, r * 2)
          continue
        }
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fill()

        // Soft halo on the bright ones
        if (s.radius > 1.6) {
          ctx.globalAlpha = 0.08 * twinkle
          ctx.beginPath()
          ctx.arc(x, y, r * 3.5, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      // The bright-table stars: diffraction spikes, as a telescope shows a star too bright for it, and a name
      ctx.strokeStyle = ink
      ctx.lineWidth = dpr
      ctx.font = `${12 * dpr}px ui-monospace, 'JetBrains Mono', 'Fira Code', Menlo, monospace`
      ctx.textBaseline = 'middle'
      const labelInk = rootStyle.getPropertyValue('--text')
      // A plate of background colour behind a label about to be drawn from (left, y), so stars don't show through it
      const plate = (left: number, y: number, width: number) => {
        ctx.globalAlpha = LABEL_PLATE_ALPHA
        ctx.fillStyle = bg
        ctx.fillRect(left - 4 * dpr, y - 9 * dpr, width + 8 * dpr, 18 * dpr)
        ctx.globalAlpha = 1
      }
      for (const s of labelled) {
        const x = cx + s.x * scale
        const y = cy - s.y * scale
        if (x < 0 || x > w || y < 0 || y > h) continue // matches the count in the footer
        const twinkle = 1 + 0.3 * Math.sin(t * s.speed + s.phase)
        const r = s.radius * dpr
        const reach = r * 4.5 * twinkle
        ctx.globalAlpha = 0.45
        ctx.beginPath()
        ctx.moveTo(x - reach, y)
        ctx.lineTo(x + reach, y)
        ctx.moveTo(x, y - reach)
        ctx.lineTo(x, y + reach)
        ctx.stroke()
        const label = s.label ?? ''
        plate(x + r + 8 * dpr, y + r + 8 * dpr, ctx.measureText(label).width)
        ctx.fillStyle = labelInk
        ctx.fillText(label, x + r + 8 * dpr, y + r + 8 * dpr)
      }

      // Satellites: text glyphs moving along their tracks, with a wake of dashes (dots would pass for stars)
      const sats = satellitesRef.current
      if (sats) {
        const sample = (Date.now() - sats.start) / sats.stepMs
        const strongInk = rootStyle.getPropertyValue('--text-strong')
        const clear = 16 * dpr // the wake starts this far behind the glyph, so slow satellites have none
        ctx.textAlign = 'center'
        ctx.strokeStyle = labelInk
        ctx.setLineDash([3 * dpr, 5 * dpr])
        for (const track of sats.tracks) {
          const here = along(track, sample)
          if (!here) continue
          const x = cx + here.x * scale
          const y = cy - here.y * scale
          if (x < 0 || x > w || y < 0 || y > h) continue

          ctx.globalAlpha = 0.8
          ctx.beginPath()
          let drawing = false
          for (let k = 1; k <= WAKE_POINTS; k++) {
            const behind = along(track, sample - k * WAKE_SPACING)
            if (!behind) break
            const bx = cx + behind.x * scale
            const by = cy - behind.y * scale
            if (Math.hypot(bx - x, by - y) < clear) continue
            if (drawing) ctx.lineTo(bx, by)
            else ctx.moveTo(bx, by)
            drawing = true
          }
          ctx.stroke()

          ctx.globalAlpha = 1
          ctx.fillStyle = strongInk
          if (track.label === undefined) {
            ctx.fillText('x', x, y)
            continue
          }
          const glyphHalf = ctx.measureText('=o=').width / 2
          plate(x - glyphHalf, y, glyphHalf + 18 * dpr + ctx.measureText(track.label).width)
          ctx.fillStyle = strongInk
          ctx.fillText('=o=', x, y)
          ctx.fillStyle = labelInk
          ctx.textAlign = 'left'
          ctx.fillText(track.label, x + 18 * dpr, y)
          ctx.textAlign = 'center'
        }
        ctx.textAlign = 'left'
        ctx.setLineDash([])
      }
      ctx.globalAlpha = 1
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [stars, labelled])

  return <canvas ref={canvasRef} />
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 250)
    return () => clearInterval(tick)
  }, [])
  return now
}

function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight })
  useEffect(() => {
    const update = () => setSize({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return size
}

function Clock({ now }: { now: Date }) {
  return (
    <time className="clock" dateTime={now.toISOString()}>
      {now.toISOString().slice(0, 19).replace('T', ' ')} UTC
    </time>
  )
}

// Greenwich mean sidereal time in degrees: how far the sky has turned past Greenwich
function siderealTime(date: Date): number {
  const daysSinceJ2000 = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / 86_400_000
  return (((280.46061837 + 360.98564736629 * daysSinceJ2000) % 360) + 360) % 360
}

function formatLatLon(lat: number, lon: number): string {
  const lonSigned = ((lon + 540) % 360) - 180 // wrap into -180..180
  return `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lonSigned).toFixed(1)}°${lonSigned >= 0 ? 'E' : 'W'}`
}

function formatRaDec(center: { ra: number; dec: number }): string {
  const hours = center.ra / 15
  const h = Math.floor(hours)
  const m = String(Math.round((hours - h) * 60)).padStart(2, '0')
  const sign = center.dec >= 0 ? '+' : '−'
  return `RA ${h}h${m}m Dec ${sign}${Math.abs(center.dec).toFixed(1)}°`
}

// A place name that arrives the way a terminal would print it: a spinner holds its spot while
// it loads, then becomes the cursor that types the name out
function TypedName({ text, loading }: { text: string; loading: boolean }) {
  const still = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const [tick, setTick] = useState(0)
  const [shown, setShown] = useState(still ? text.length : 0)
  const busy = loading || shown < text.length

  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => {
      setTick((t) => t + 1)
      if (!loading) setShown((n) => Math.min(n + 1, text.length))
    }, TYPE_MS)
    return () => clearInterval(timer)
  }, [busy, loading, text])

  return (
    <>
      {text.slice(0, shown)}
      {busy && SPINNER[Math.floor(tick / 2) % SPINNER.length]}
    </>
  )
}

function ViewInfo({
  view,
  satellites,
  ground,
  now,
}: {
  view: View
  satellites: Satellites | null
  ground: Place | 'loading' | null
  now: Date
}) {
  const { width, height } = useWindowSize()
  // The view centre is straight overhead where local sidereal time equals its RA
  const overheadLon = view.center.ra - siderealTime(now)
  const coordinates = formatLatLon(view.center.dec, overheadLon)
  // The text to type: empty while loading, null if the place could not be named (coordinates alone, then)
  const named =
    ground === 'loading' ? '' : ground?.name ? `${ground.kind === 'sea' ? 'the ' : ''}${ground.name}` : null
  const acrossUnits = width / scaleFor(width, height)
  const acrossDeg = (4 * Math.atan(acrossUnits / 4) * 180) / Math.PI
  const halfWidth = acrossUnits / 2
  const halfHeight = height / scaleFor(width, height) / 2
  const brightInView = view.stars.filter(
    (s) => s.label !== undefined && Math.abs(s.x) <= halfWidth && Math.abs(s.y) <= halfHeight,
  ).length
  const sample = satellites ? (now.getTime() - satellites.start) / satellites.stepMs : 0
  const satellitesInView = (satellites?.tracks ?? []).filter((track) => {
    const here = along(track, sample)
    return here !== null && Math.abs(here.x) <= halfWidth && Math.abs(here.y) <= halfHeight
  }).length

  return (
    <p className="view">
      looking straight up from{' '}
      {named !== null ? (
        <>
          {/* keyed by the name, so a new one types itself out afresh */}
          <TypedName key={named} text={named} loading={ground === 'loading'} /> ({coordinates})
        </>
      ) : (
        coordinates
      )}
      <br />
      tile {view.pixel + 1}/{view.tiles} · {formatRaDec(view.center)} · {Math.round(acrossDeg)}° of sky across
      {brightInView > 0 && (
        <>
          <br />
          <span title="Gaia DR4's bright-star table: stars that saturate the normal pipeline, measured in a special observing mode">
            ┼ {brightInView} too bright for Gaia's normal mode
          </span>
        </>
      )}
      {satellitesInView > 0 && (
        <>
          <br />
          <span title="Positions computed from CelesTrak orbital elements, as seen from the place on Earth beneath this sky">
            =o= {satellitesInView} {satellitesInView === 1 ? 'satellite' : 'satellites'} passing over
          </span>
        </>
      )}
    </p>
  )
}

export default function App() {
  const now = useNow()
  // Degrees of sky around the centre that this screen needs
  const [radius, setRadius] = useState(() => radiusToCover(window.innerWidth, window.innerHeight))
  const [view, setView] = useState<View | null>(null)
  // What's loading decides where the indicator shows: under the title, or on the button that was clicked
  const [loading, setLoading] = useState<'none' | 'sky' | 'elsewhere'>('sky')
  const [error, setError] = useState<string | null>(null)
  const latestRequest = useRef(0)

  // Refetch if the screen grows past what's been fetched
  useEffect(() => {
    const update = () => setRadius((r) => Math.max(r, radiusToCover(window.innerWidth, window.innerHeight)))
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  // The current view stays up until the new one has fully arrived; late responses are dropped
  const load = (path: string, kind: 'sky' | 'elsewhere') => {
    const id = ++latestRequest.current
    setLoading(kind)
    setError(null)
    fetch(path)
      .then((res) => {
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
        return res.json() as Promise<SkyResponse>
      })
      .then((data) => {
        if (id !== latestRequest.current) return
        setView({ pixel: data.pixel, tiles: data.tiles, center: data.center, stars: place(data.stars, data.center) })
      })
      .catch((err: unknown) => {
        if (id === latestRequest.current) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (id === latestRequest.current) setLoading('none')
      })
  }

  const radiusQuery = `&radius=${radius}`

  // Refetch the current tile whenever the radius changes (and once on mount)
  const pixel = view?.pixel ?? 0
  useEffect(() => {
    load(`/api/stars?pixel=${pixel}${radiusQuery}`, 'sky')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radiusQuery])

  // Satellites move, so they are polled: each answer covers the next minute and a half of every path
  const [satellites, setSatellites] = useState<Satellites | null>(null)
  const center = view?.center
  useEffect(() => {
    if (!center) return
    let cancelled = false
    const poll = () => {
      fetch(`/api/satellites?pixel=${pixel}${radiusQuery}`)
        .then((res) => (res.ok ? (res.json() as Promise<SatellitesResponse>) : null))
        .then((data) => {
          if (!cancelled) setSatellites(data && placeSatellites(data, center))
        })
        .catch(() => {
          if (!cancelled) setSatellites(null) // the sky is fine without them
        })
    }
    poll()
    const timer = setInterval(poll, SATELLITE_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
      setSatellites(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center, radiusQuery])

  // The spot beneath the view drifts west, so its name is asked for again every minute
  const [ground, setGround] = useState<Place | 'loading' | null>('loading')
  useEffect(() => {
    if (!center) return
    let cancelled = false
    const poll = () => {
      fetch(`/api/place?pixel=${pixel}`)
        .then((res) => (res.ok ? (res.json() as Promise<Place>) : null))
        .then((data) => {
          if (!cancelled) setGround(data)
        })
        .catch(() => {
          if (!cancelled) setGround(null) // the coordinates alone still show
        })
    }
    poll()
    const timer = setInterval(poll, PLACE_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
      setGround('loading')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center])

  const goElsewhere = () => load(`/api/stars/random?avoid=${pixel}${radiusQuery}`, 'elsewhere')

  return (
    <>
      <h1 className="title">spite</h1>
      <button type="button" className="elsewhere" disabled={loading !== 'none'} onClick={goElsewhere}>
        {loading === 'elsewhere' ? 'loading…' : 'go somewhere else'}
      </button>
      {error && <p className="status">Couldn't load the sky: {error}</p>}
      {!error && loading === 'sky' && <p className="status">{view ? 'Loading more sky…' : 'Loading the sky…'}</p>}
      {view && <Sky stars={view.stars} satellites={satellites} />}
      {view && <ViewInfo view={view} satellites={satellites} ground={ground} now={now} />}
      <Clock now={now} />
    </>
  )
}
