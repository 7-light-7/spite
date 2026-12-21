import { useEffect, useMemo, useRef, useState } from 'react'
import Sky, { MAX_FOV, MIN_FOV, type NamedStar, type Satellites, type SkyHandle } from './Sky'
import { BOOST_SPEED, FULL_SPEED, MEGA_SPEED, SLING_MAX, ULTRA_SPEED, SATELLITES_GONE, THROTTLE_STEPS, type Telemetry } from './flight'
import {
  type Look,
  LIGHT_YEARS,
  formatPace,
  clamp,
  deg,
  formatDistance,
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
const MUTED_KEY = 'spite.muted'
const FAREWELL_MS = 3500 // how long the farewell holds before the flight readout takes its place
const TOUCH = window.matchMedia('(pointer: coarse)').matches // fingers, not a mouse
const TAPE_CELLS = TOUCH ? 13 : 21 // width of the compass; the middle cell is dead ahead
const TAPE_SPAN = 90 // degrees from the middle of the compass to either end
const BAR_CELLS = 20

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
    <p className={TOUCH ? 'view farewell touch' : 'view farewell'}>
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

// Which way home is. A strip stands for the half of space in front of the ship, with E where
// Earth lies along it; at an end, an arrow says it is behind and which way round is shorter.
// The mark after it says whether to climb or dive.
function Compass({ flight }: { flight: Telemetry }) {
  const cells = Array.from({ length: TAPE_CELLS }, () => '-')
  const middle = (TAPE_CELLS - 1) / 2
  cells[middle] = '|'
  let vertical = ' '
  if (flight.home) {
    const { yaw, pitch } = flight.home
    if (Math.abs(yaw) > TAPE_SPAN) cells[yaw < 0 ? 0 : TAPE_CELLS - 1] = yaw < 0 ? '<' : '>'
    else cells[Math.round(middle + (yaw / TAPE_SPAN) * middle)] = 'E'
    vertical = pitch > 8 ? '^' : pitch < -8 ? 'v' : ' '
  } else {
    cells[middle] = 'E'
  }
  return (
    <p className="compass" title="Where Earth is from the ship's nose">
      earth [{cells.join('')}] {vertical} {formatDistance(flight.fromHome)}
      {/* A phone has no room for the gauge: its speed rides on the compass's row, as a number */}
      {TOUCH && !flight.returning && ` · ${(flight.speed * LIGHT_YEARS).toFixed(flight.speed * LIGHT_YEARS >= 100 ? 0 : 1)} ly/s`}
    </p>
  )
}

// The speedometer, in light-years a second. The needle is on a logarithmic scale, or the
// throttle's speeds would not register beside the boosts'.
const GAUGE_CELLS = 30
const GAUGE_FLOOR = FULL_SPEED / 100
const gaugeAlong = (speed: number) => Math.log(speed / GAUGE_FLOOR) / Math.log(SLING_MAX / GAUGE_FLOOR)
// The scale under the needle: a mark at each tenfold, in light-years a second
const GAUGE_SCALE = (() => {
  const row = Array.from({ length: GAUGE_CELLS + 2 }, () => ' ')
  for (const [label, lightYears] of [['0.1', 0.1], ['1', 1], ['10', 10], ['100', 100]] as const) {
    const at = 1 + Math.round(gaugeAlong(lightYears / LIGHT_YEARS) * GAUGE_CELLS) - Math.floor(label.length / 2)
    for (let i = 0; i < label.length; i++) row[at + i] = label[i]
  }
  return row.join('')
})()
function Speedometer({ flight }: { flight: Telemetry }) {
  const filled = flight.speed > GAUGE_FLOOR ? clamp(Math.ceil(gaugeAlong(flight.speed) * GAUGE_CELLS), 1, GAUGE_CELLS) : 0
  return (
    <p className="speed" title="The ship's speed, in light-years a second">
      [{'|'.repeat(filled).padEnd(GAUGE_CELLS, '.')}]
      <br />
      {GAUGE_SCALE}
      <br />
      {formatPace(flight.speed)}
    </p>
  )
}

// ---- flying by touch: a stick under the left thumb, buttons under the right ----

const STICK_REACH = 44 // pixels the knob travels from the middle to all the way over

// Push it and the ship turns that way for as long as it is held: the further, the faster
function Stick({ onStick }: { onStick: (x: number, y: number) => void }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 })
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    let x = (event.clientX - (box.left + box.width / 2)) / STICK_REACH
    let y = (event.clientY - (box.top + box.height / 2)) / STICK_REACH
    const far = Math.hypot(x, y)
    if (far > 1) {
      x /= far
      y /= far
    }
    setKnob({ x, y })
    onStick(x, -y) // up the screen is nose up
  }
  const release = () => {
    setKnob({ x: 0, y: 0 })
    onStick(0, 0)
  }
  // Taken off the screen mid-push (the flight ends), the ship must not be left turning
  useEffect(() => () => onStick(0, 0), []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      className="stick"
      role="application"
      aria-label="steering stick"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        move(event)
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event)
      }}
      onPointerUp={release}
      onPointerCancel={release}
    >
      <span className="knob" style={{ transform: `translate(${knob.x * STICK_REACH}px, ${knob.y * STICK_REACH}px)` }}>
        +
      </span>
    </div>
  )
}

const LOCK_MS = 3000 // a boost held this long stays on when let go

// A boost that lasts as long as the thumb is on it. Held for three seconds it locks, shown in
// brackets, and the thumb can come off; a tap on it, or a drift, lets it go again.
function Hold({ level, flight, onBoost, children }: { level: number; flight: Telemetry; onBoost: (level: number) => void; children: string }) {
  const lit = flight.boost === level || (level === 3 && flight.charge > 0)
  const [latched, setLatched] = useState(false)
  const [holding, setHolding] = useState(false)
  const locked = latched && lit // anything else that ends the boost ends the lock with it
  const press = useRef({ timer: 0, locked: false, releasing: false })
  useEffect(() => () => window.clearTimeout(press.current.timer), [])
  const release = () => {
    window.clearTimeout(press.current.timer)
    setHolding(false)
    if (press.current.releasing) press.current.releasing = false
    else if (!press.current.locked) onBoost(0)
  }
  return (
    <button
      type="button"
      className={locked ? 'hold locked' : holding ? 'hold holding' : 'hold'}
      aria-pressed={lit}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        if (locked) {
          // A tap on a locked boost lets it go
          press.current.locked = false
          press.current.releasing = true
          setLatched(false)
          onBoost(0)
          return
        }
        press.current.locked = false
        setLatched(false)
        setHolding(true)
        onBoost(level)
        press.current.timer = window.setTimeout(() => {
          press.current.locked = true
          setLatched(true)
        }, LOCK_MS)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onContextMenu={(event) => event.preventDefault()}
    >
      {locked ? `[${children}]` : children}
      {/* Under the name: what holding on will do, then that it has; a bar along the bottom fills meanwhile */}
      <small>{locked ? 'locked · tap' : holding ? 'hold to lock' : '\u00a0'}</small>
    </button>
  )
}

// A button that answers the moment a finger lands on it, whatever else is being held. A phone only
// sends a click for a touch made alone, so with a thumb on the stick or on a boost, onClick never
// comes. The click is still listened for, but only the keyboard's (which has no pointer behind it).
const tap = (act: () => void) => ({
  onPointerDown: (event: React.PointerEvent) => {
    if (event.button === 0) act()
  },
  onClick: (event: React.MouseEvent) => {
    if (event.detail === 0) act()
  },
})

// A phone flies on the boosts alone: no throttle to step, just three strengths of push, each for
// as long as it is held, and the drift. Fewer buttons, so each can be big.
function Pad({
  flight,
  onBoost,
  muted,
  onMute,
  onDrift,
}: {
  flight: Telemetry
  onBoost: (level: number) => void
  muted: boolean
  onMute: () => void
  onDrift: () => void
}) {
  const drifting = flight.drift > 0
  return (
    <div className="pad">
      <button type="button" className="minor" aria-pressed={!muted} {...tap(onMute)} aria-label="engine sound">
        {muted ? 'muted' : 'sound'}
      </button>
      <Hold level={1} flight={flight} onBoost={onBoost}>
        boost
      </Hold>
      <Hold level={2} flight={flight} onBoost={onBoost}>
        mega
      </Hold>
      <Hold level={3} flight={flight} onBoost={onBoost}>
        ultra
      </Hold>
      <button type="button" aria-pressed={drifting} {...tap(onDrift)}>
        {drifting ? 'sling' : 'drift'}
      </button>
    </div>
  )
}

const HUD_CLASS = TOUCH ? 'view hud touch' : 'view hud'

// The flight readout: speed, and what the ship is near
function Hud({ flight }: { flight: Telemetry }) {
  if (flight.returning) {
    return (
      <p className={HUD_CLASS}>
        <TypedName text="heading home" loading={false} />
      </p>
    )
  }
  const reverse = !flight.boost && flight.throttle < 0
  const steps = Math.abs(flight.throttle)
  const mega = flight.boost === 2
  const ultra = flight.boost === 3
  const bar = flight.boost
    ? '>'.repeat(THROTTLE_STEPS)
    : (reverse ? '<' : '#').repeat(steps) + '.'.repeat(THROTTLE_STEPS - steps)
  const asked = ultra ? ULTRA_SPEED : mega ? MEGA_SPEED : flight.boost ? BOOST_SPEED : (FULL_SPEED * steps) / THROTTLE_STEPS
  // Slowing to go into reverse, held back by a star close by, or still carrying speed with the engine off
  const drifting = flight.drift > 0
  const note = drifting || flight.sling || flight.charge > 0
    ? ''
    : flight.braking
    ? ' · braking'
    : flight.speed < asked * 0.9
      ? ' · held'
      : flight.speed > asked * 1.1 + 1e-6
        ? ' · coasting'
        : ''
  return (
    <p className={HUD_CLASS}>
      {drifting ? (
        // The bar runs down as the drift runs out
        <>drift    [{'~'.repeat(Math.ceil(flight.drift * THROTTLE_STEPS)).padEnd(THROTTLE_STEPS, '.')}]</>
      ) : flight.charge > 0 ? (
        // Power gathering for the ultra mega boost
        <>charging [{'='.repeat(Math.floor(flight.charge * THROTTLE_STEPS)).padEnd(THROTTLE_STEPS, '.')}]</>
      ) : flight.sling ? (
        <>sling    [{'>'.repeat(THROTTLE_STEPS)}]&gt;&gt;&gt;&gt;&gt;&gt;</>
      ) : (
        <>
          {ultra ? 'ultra   ' : mega ? 'mega    ' : flight.boost ? 'boost   ' : reverse ? 'reverse ' : TOUCH ? 'engine  ' : 'throttle'} [{bar}]{ultra ? '>>>>' : mega ? '>>' : ''}
        </>
      )}{note}
      <br />
      {TOUCH ? (
        // On a phone, one line: what the nose is on if anything, else what is nearest
        flight.target ? (
          <>
            at {flight.target.name} · {formatDistance(flight.target.distance)}
          </>
        ) : flight.near ? (
          <>
            near {flight.near.name ?? 'a star'} · {formatDistance(flight.near.distance)}
          </>
        ) : (
          'charting'
        )
      ) : (
        <>
          {flight.near ? (
            <>
              near {flight.near.name ?? 'an unnamed star'} · {formatDistance(flight.near.distance)}
            </>
          ) : (
            'charting'
          )}
          <br />
          {flight.target ? (
            <>
              pointed at {flight.target.name} · {formatDistance(flight.target.distance)}
            </>
          ) : (
            'pointed at open sky'
          )}
          <br />
        </>
      )}
      {!TOUCH && (
        <span className="keys">
          {(drifting
            ? [
                ['w a s d', 'spin the ship'],
                ['mouse', 'look around it'],
                ['r-click', 'sling out'],
              ]
            : [
                ['w s', 'throttle, reverse'],
                ['a d', 'roll'],
                ['shift', 'boost'],
                ['f', 'mega boost'],
                ['space', 'hold: ultra boost'],
                ['r-click', 'drift'],
                ['x', 'cut engine'],
                ['m', 'mute'],
                flight.steering ? ['esc', 'free the mouse'] : ['click', 'steer with mouse'],
              ]
          )
            .map(([key, does]) => `${key.padEnd(8)} ${does}`)
            .join('\n')}
        </span>
      )}
    </p>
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
  // 'returning' is the jump home: still away from Earth, but no longer flying
  const [mode, setMode] = useState<'earth' | 'flying' | 'returning'>(opened.away ? 'flying' : 'earth')
  const away = mode !== 'earth'
  const [flight, setFlight] = useState<Telemetry | null>(null)
  const [progress, setProgress] = useState({ loaded: 0, total: 0 })
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const [counts, setCounts] = useState({ bright: 0, satellites: 0 })

  // Nothing is asked of the backend about a view that is still moving
  const settled = useSettled(look, SETTLE_MS)
  const moving = settled !== look
  const ra = settled.ra.toFixed(2)
  const dec = settled.dec.toFixed(2)

  useEffect(() => writeHash(settled, mode === 'flying'), [settled, mode])
  useEffect(() => {
    const onHash = () => {
      const next = readHash()
      setMode((now) => (next.away ? 'flying' : now === 'earth' ? 'earth' : 'returning'))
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
  // From Earth, what the view takes in; from the ship, the whole half of the sky above the place it left
  const radius = away
    ? MAX_SATELLITE_RADIUS
    : Math.min(MAX_SATELLITE_RADIUS, Math.ceil(fovToCorner(settled.fov, aspect) + SATELLITE_MARGIN))
  // In flight they are only drawn close to home, so only asked for there
  const nearHome = !away || (flight !== null && flight.fromHome < SATELLITES_GONE)
  useEffect(() => {
    if (!nearHome) return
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
  }, [ra, dec, radius, nearHome])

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

  // Leaving Earth: the footer fades out, the farewell types itself where it was, and then
  // the flight readout takes over
  const [stage, setStage] = useState<'footer' | 'farewell' | 'hud'>('footer')
  useEffect(() => {
    if (!away) return
    const first = setTimeout(() => setStage('farewell'), FADE_MS)
    const second = setTimeout(() => setStage('hud'), FADE_MS + FAREWELL_MS)
    return () => {
      clearTimeout(first)
      clearTimeout(second)
      setStage('footer')
    }
  }, [away])

  // The engine's sound, and whether the visitor has silenced it (remembered between visits)
  const [muted, setMuted] = useState(() => {
    try {
      return window.localStorage.getItem(MUTED_KEY) === '1'
    } catch {
      return false
    }
  })
  const toggleMute = () =>
    setMuted((was) => {
      try {
        window.localStorage.setItem(MUTED_KEY, was ? '0' : '1')
      } catch {
        // private browsing: muted for this visit only
      }
      return !was
    })
  useEffect(() => {
    if (!away) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'm' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) toggleMute()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [away])

  const leave = () => {
    setMode('flying')
    sky.current?.capture() // while this is still a click: a browser only gives the mouse up to one
  }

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
        satellites={satellites}
        flying={mode === 'flying'}
        muted={muted}
        onLook={setLook}
        onProgress={(loaded, total) => setProgress({ loaded, total })}
        onError={setError}
        onCounts={setCounts}
        onTouched={() => setTouched(true)}
        onFlight={setFlight}
        onHome={() => {
          setMode('earth')
          setFlight(null)
        }}
      />
      <h1 className="title">spite</h1>
      {/* In flight the screen is the ship's: a compass home, a readout, and the way back */}
      {away ? (
        <>
          {flight && <Compass flight={flight} />}
          {flight && !flight.returning && !TOUCH && <Speedometer flight={flight} />}
          <button type="button" className="return" disabled={mode === 'returning'} onClick={() => setMode('returning')}>
            return to earth
          </button>
          {!TOUCH && (
            <button type="button" className="sound" aria-pressed={!muted} onClick={toggleMute}>
              sound [{muted ? 'off' : 'on'}]
            </button>
          )}
        </>
      ) : (
        <>
          <button type="button" className="elsewhere" onClick={goElsewhere}>
            go somewhere else
          </button>
          <button type="button" className="leave" disabled={loadingSky} onClick={leave}>
            leave earth
          </button>
        </>
      )}
      {error ? (
        <p className="status">Couldn't load the sky: {error}</p>
      ) : loadingSky ? (
        <Progress {...progress} />
      ) : (
        <p className={touched || away ? 'status hidden' : 'status'} aria-hidden={touched || away}>
          drag to look · {TOUCH ? 'pinch' : 'scroll'} to zoom
        </p>
      )}
      <ViewInfo look={look} ground={groundNow} counts={counts} hidden={away} now={now} />
      {away && stage === 'farewell' && <Farewell />}
      {away && stage === 'hud' && flight && (
        <Hud flight={flight} />
      )}
      {TOUCH && away && flight && !flight.returning && (
        <>
          <Stick onStick={(x, y) => sky.current?.stick(x, y)} />
          <Pad
            flight={flight}
            onBoost={(level) => sky.current?.boost(level)}
            muted={muted}
            onMute={toggleMute}
            onDrift={() => sky.current?.drift()}
          />
        </>
      )}
      {!away && <Credits />}
      {!away && <Clock now={now} />}
    </>
  )
}
