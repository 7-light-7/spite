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
function place(stars: Star[], center: { ra: number; dec: number }): PlacedStar[] {
  const dec0 = rad(center.dec)
  const sinDec0 = Math.sin(dec0)
  const cosDec0 = Math.cos(dec0)

  const placed = stars.map((s) => {
    const dec = rad(s.dec)
    const dRa = rad(s.ra - center.ra)
    const sinDec = Math.sin(dec)
    const cosDec = Math.cos(dec)
    const k = 2 / (1 + sinDec0 * sinDec + cosDec0 * cosDec * Math.cos(dRa))
    return {
      x: -k * cosDec * Math.sin(dRa), // east is to the left when looking up
      y: k * (cosDec0 * sinDec - sinDec0 * cosDec * Math.cos(dRa)),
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

function Sky({ stars }: { stars: PlacedStar[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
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
      ctx.fillStyle = rootStyle.getPropertyValue('--bg')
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
        ctx.globalAlpha = 1
        ctx.fillStyle = labelInk
        ctx.fillText(s.label ?? '', x + r + 8 * dpr, y + r + 8 * dpr)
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

function ViewInfo({ view, now }: { view: View; now: Date }) {
  const { width, height } = useWindowSize()
  // The view centre is straight overhead where local sidereal time equals its RA
  const overheadLon = view.center.ra - siderealTime(now)
  const acrossUnits = width / scaleFor(width, height)
  const acrossDeg = (4 * Math.atan(acrossUnits / 4) * 180) / Math.PI
  const halfWidth = acrossUnits / 2
  const halfHeight = height / scaleFor(width, height) / 2
  const brightInView = view.stars.filter(
    (s) => s.label !== undefined && Math.abs(s.x) <= halfWidth && Math.abs(s.y) <= halfHeight,
  ).length

  return (
    <p className="view">
      looking straight up from {formatLatLon(view.center.dec, overheadLon)}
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

  const goElsewhere = () => load(`/api/stars/random?avoid=${pixel}${radiusQuery}`, 'elsewhere')

  return (
    <>
      <h1 className="title">spite</h1>
      <button type="button" className="elsewhere" disabled={loading !== 'none'} onClick={goElsewhere}>
        {loading === 'elsewhere' ? 'loading…' : 'go somewhere else'}
      </button>
      {error && <p className="status">Couldn't load the sky: {error}</p>}
      {!error && loading === 'sky' && <p className="status">{view ? 'Loading more sky…' : 'Loading the sky…'}</p>}
      {view && <Sky stars={view.stars} />}
      {view && <ViewInfo view={view} now={now} />}
      <Clock now={now} />
    </>
  )
}
