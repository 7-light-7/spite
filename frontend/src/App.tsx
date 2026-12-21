import { useEffect, useMemo, useRef, useState } from 'react'
import Sky, { MAX_FOV, MIN_FOV, type NamedStar, type Satellites, type SkyHandle } from './Sky'
import {
  type Look,
  clamp,
  deg,
  formatLatLon,
  formatRaDec,
  fovAcross,
  fovToCorner,
  siderealTime,
  unit,
} from './astro'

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

// Where the page opens: 42 degrees of sky across most of the short edge, as it always has
const DEFAULT_LOOK: Look = { ra: 45, dec: 19.47, fov: 45.6 }
const SETTLE_MS = 600 // the view has to hold still this long before anything is asked about it
const SATELLITE_POLL_MS = 30_000
const SATELLITE_MARGIN = 5 // degrees fetched beyond the corners, so a small turn needs no new answer
const MAX_SATELLITE_RADIUS = 90
const PLACE_POLL_MS = 60_000
const PLACE_RETRY_MS = 5_000 // an unnamed spot may only mean the geocoder was busy
const SPINNER = ['|', '/', '-', '\\']
const TYPE_MS = 40 // per character typed; the spinner turns at half that rate
const FADE_MS = 800 // matches the footer's opacity transition in index.css
const FAREWELL = 'See you later, space cowboy'
const BAR_CELLS = 20
const TOUCH = window.matchMedia('(pointer: coarse)').matches // fingers, not a mouse

// The view lives in the address, so a spot can be shared: #ra=83.8&dec=-5.4&fov=20
// "away" stands in for having left Earth until there is a ship to leave in
function readHash(): { look: Look; away: boolean } {
  const params = new URLSearchParams(window.location.hash.slice(1))
  const number = (key: string, fallback: number, low: number, high: number) => {
    const value = Number(params.get(key) ?? NaN)
    return Number.isFinite(value) ? clamp(value, low, high) : fallback
  }
  return {
    look: {
      ra: ((number('ra', DEFAULT_LOOK.ra, -360, 720) % 360) + 360) % 360,
      dec: number('dec', DEFAULT_LOOK.dec, -90, 90),
      fov: number('fov', DEFAULT_LOOK.fov, MIN_FOV, MAX_FOV),
    },
    away: params.has('away'),
  }
}

function writeHash(look: Look, away: boolean) {
  const hash = `#ra=${look.ra.toFixed(2)}&dec=${look.dec.toFixed(2)}&fov=${look.fov.toFixed(1)}${away ? '&away' : ''}`
  if (hash !== window.location.hash) window.history.replaceState(null, '', hash)
}

function placeSatellites(data: SatellitesResponse): Satellites {
  const stepMs = data.step * 1000
  return {
    // The response describes "now" as the server saw it; pin that to this clock on arrival,
    // so the two clocks never need to agree
    start: Date.now() - data.past * stepMs,
    stepMs,
    tracks: data.satellites.map((s) => ({
      label: s.group === 'starlink' ? undefined : s.name.toLowerCase().replace(/\s+/g, ' '),
      path: Float32Array.from(s.path.flatMap(([ra, dec]) => unit(ra, dec))),
    })),
  }
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 250)
    return () => clearInterval(tick)
  }, [])
  return now
}

function useAspect(): number {
  const [aspect, setAspect] = useState(window.innerWidth / window.innerHeight)
  useEffect(() => {
    const update = () => setAspect(window.innerWidth / window.innerHeight)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return aspect
}

// A value that only changes once it has stopped changing for a while
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

function Clock({ now }: { now: Date }) {
  return (
    <time className="clock" dateTime={now.toISOString()}>
      {now.toISOString().slice(0, 19).replace('T', ' ')} UTC
    </time>
  )
}

// Text that arrives the way a terminal would print it: a spinner holds its spot while
// it loads, then becomes the cursor that types it out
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

// What replaces the footer once Earth is behind us
function Farewell() {
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setLoading(false), 600)
    return () => clearTimeout(timer)
  }, [])
  return (
    <p className="view farewell">
      <TypedName text={FAREWELL} loading={loading} />
    </p>
  )
}

// Who the data belongs to. OpenStreetMap and the IAU ask to be credited where their data is shown.
const CREDITS: { what: string; who: string; href: string }[] = [
  { what: 'stars', who: 'ESA/Gaia/DPAC, Gaia DR4', href: 'https://www.cosmos.esa.int/web/gaia/release' },
  { what: 'star names', who: 'IAU Working Group on Star Names (CC BY)', href: 'https://www.iau.org/public/themes/naming_stars/' },
  { what: 'satellites', who: 'CelesTrak', href: 'https://celestrak.org/' },
  { what: 'places', who: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' },
  { what: 'seas', who: 'Marine Regions (Flanders Marine Institute)', href: 'https://www.marineregions.org/' },
]

function Credits() {
  return (
    <details className="credits">
      <summary>credits</summary>
      <ul>
        {CREDITS.map((credit) => (
          <li key={credit.what}>
            {credit.what}:{' '}
            <a href={credit.href} target="_blank" rel="noopener noreferrer">
              {credit.who}
            </a>
          </li>
        ))}
      </ul>
    </details>
  )
}

// The sky streams in brightest first; this counts it in
function Progress({ loaded, total }: { loaded: number; total: number }) {
  const cells = total > 0 ? Math.floor((loaded / total) * BAR_CELLS) : 0
  return (
    <p className="status">
      [{'#'.repeat(cells)}
      {'.'.repeat(BAR_CELLS - cells)}] {total > 0 ? `${loaded.toLocaleString('en')} stars` : 'finding the sky'}
    </p>
  )
}

function ViewInfo({
  look,
  ground,
  counts,
  hidden,
  now,
}: {
  look: Look
  ground: Place | 'loading' | null
  counts: { bright: number; satellites: number }
  hidden: boolean
  now: Date
}) {
  const aspect = useAspect()
  // The view centre is straight overhead where local sidereal time equals its RA
  const coordinates = formatLatLon(look.dec, look.ra - siderealTime(now))
  // The text to type: empty while loading, null if the place could not be named (coordinates alone, then)
  const named =
    ground === 'loading' ? '' : ground?.name ? `${ground.kind === 'sea' ? 'the ' : ''}${ground.name}` : null

  return (
    <p className={hidden ? 'view hidden' : 'view'} aria-hidden={hidden}>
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
      {formatRaDec(look)} · {Math.round(fovAcross(look.fov, aspect))}° of sky across
      {counts.bright > 0 && (
        <>
          <br />
          <span title="Gaia DR4's bright-star table: stars that saturate the normal pipeline, measured in a special observing mode">
            ┼ {counts.bright} too bright for Gaia's normal mode
          </span>
        </>
      )}
      {counts.satellites > 0 && (
        <>
          <br />
          <span title="Positions computed from CelesTrak orbital elements, as seen from the place on Earth beneath this sky">
            =o= {counts.satellites} {counts.satellites === 1 ? 'satellite' : 'satellites'} passing over
          </span>
        </>
      )}
    </p>
  )
}

export default function App() {
  const now = useNow()
  const aspect = useAspect()
  const sky = useRef<SkyHandle>(null)
  const [opened] = useState(readHash)
  const [look, setLook] = useState(opened.look)
  const [away, setAway] = useState(opened.away)
  const [progress, setProgress] = useState({ loaded: 0, total: 0 })
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const [folded, setFolded] = useState(false)
  const [counts, setCounts] = useState({ bright: 0, satellites: 0 })

  // Nothing is asked of the backend about a view that is still moving
  const settled = useSettled(look, SETTLE_MS)
  const moving = settled !== look
  const ra = settled.ra.toFixed(2)
  const dec = settled.dec.toFixed(2)

  useEffect(() => writeHash(settled, away), [settled, away])
  useEffect(() => {
    const onHash = () => {
      const next = readHash()
      setAway(next.away)
      sky.current?.goTo(next.look.ra, next.look.dec)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // The few hundred stars with names; the bright-table ones among them get labels
  const [named, setNamed] = useState<NamedStar[]>([])
  useEffect(() => {
    fetch('/api/sky/named')
      .then((res) => (res.ok ? (res.json() as Promise<NamedStar[]>) : []))
      .then(setNamed)
      .catch(() => {}) // the sky is fine without labels
  }, [])

  // Satellites move, so they are polled: each answer covers the next minute and a half of every path.
  // The last answer stays up while the next is fetched; paths are directions on the sky, good from any view.
  const [satellites, setSatellites] = useState<Satellites | null>(null)
  const radius = Math.min(MAX_SATELLITE_RADIUS, Math.ceil(fovToCorner(settled.fov, aspect) + SATELLITE_MARGIN))
  useEffect(() => {
    if (away) return
    let cancelled = false
    const poll = () => {
      fetch(`/api/satellites?ra=${ra}&dec=${dec}&radius=${radius}`)
        .then((res) => (res.ok ? (res.json() as Promise<SatellitesResponse>) : null))
        .then((data) => {
          // A refusal (too many requests, no elements yet) leaves the last answer up: its paths run out by themselves
          if (!cancelled && data) setSatellites(placeSatellites(data))
        })
        .catch(() => {}) // the sky is fine without them
    }
    poll()
    const timer = setInterval(poll, SATELLITE_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [ra, dec, radius, away])

  // The spot beneath the view drifts west, so its name is asked for again every minute
  const [ground, setGround] = useState<{ at: string; place: Place | null } | null>(null)
  const spot = `${ra},${dec}`
  useEffect(() => {
    if (away) return
    let cancelled = false
    let timer = 0
    const poll = () => {
      fetch(`/api/place?ra=${ra}&dec=${dec}`)
        .then((res) => (res.ok ? (res.json() as Promise<Place>) : null))
        .catch(() => null) // the coordinates alone still show
        .then((place) => {
          if (cancelled) return
          setGround({ at: `${ra},${dec}`, place })
          timer = window.setTimeout(poll, place?.name ? PLACE_POLL_MS : PLACE_RETRY_MS)
        })
    }
    poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [ra, dec, away])
  // A name belongs to the spot it was asked for: while the view moves, or before its answer, the spinner holds
  const groundNow = moving || ground?.at !== spot ? 'loading' : ground.place

  // Leaving Earth: the footer fades out, then the farewell types itself where it was
  const [farewell, setFarewell] = useState(false)
  useEffect(() => {
    if (!away) return
    const timer = setTimeout(() => setFarewell(true), FADE_MS)
    return () => {
      clearTimeout(timer)
      setFarewell(false)
    }
  }, [away])

  const goElsewhere = () => {
    // Anywhere on the sphere, evenly, short of the poles
    sky.current?.goTo(Math.random() * 360, clamp(deg(Math.asin(2 * Math.random() - 1)), -80, 80))
  }

  const loadingSky = progress.total === 0 || progress.loaded < progress.total
  return (
    <>
      <Sky
        ref={sky}
        initial={opened.look}
        named={named}
        satellites={away ? null : satellites}
        onLook={setLook}
        onProgress={(loaded, total) => setProgress({ loaded, total })}
        onError={setError}
        onCounts={setCounts}
        onTouched={() => setTouched(true)}
      />
      <h1 className="title">spite</h1>
      <button type="button" className="elsewhere" onClick={goElsewhere}>
        go somewhere else
      </button>
      {error ? (
        <p className="status">Couldn't load the sky: {error}</p>
      ) : loadingSky ? (
        <Progress {...progress} />
      ) : (
        <p className={touched ? 'status hidden' : 'status'} aria-hidden={touched}>
          drag to look · {TOUCH ? 'pinch' : 'scroll'} to zoom
        </p>
      )}
      {/* The text along the bottom. On a wide screen each piece sits in its own corner; on a
          narrow one they stack, and the toggle folds them away to leave the sky clear. */}
      <footer className={folded ? 'foot folded' : 'foot'}>
        <Clock now={now} />
        <Credits />
        <button
          type="button"
          className="fold"
          aria-expanded={!folded}
          aria-label={folded ? 'show the text' : 'hide the text'}
          onClick={() => setFolded(!folded)}
        >
          {folded ? '[+]' : '[-]'}
        </button>
        <ViewInfo look={look} ground={groundNow} counts={counts} hidden={away} now={now} />
        {farewell && <Farewell />}
      </footer>
    </>
  )
}
