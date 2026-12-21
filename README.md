# spite

<img alt="The night sky from Earth, dark theme, with the footer and credits" src="docs/screenshots/earth-opening.png" />

My personal site is the real night sky, in 3D: 289,649 Gaia stars at their measured distances, twinkling, with the satellites crossing right now. Drag to look around, scroll to zoom, or [leave Earth in a ship](#flight) and fly out among them.

Live at [spite.coffee](https://spite.coffee).

## What it shows

- **Stars** from Gaia DR4, sized and dimmed by magnitude, streamed in brightest first.
- **Zoom** from 75° of sky down to 4°. Fainter stars come into view as you zoom in. The view is kept in the address (`#ra=83.8&dec=-5.4&fov=20`), so a spot can be shared.
- **The brightest stars**, with diffraction spikes and their names.
- **Satellites** in real time: `=o=` and a name for stations, bright satellites, science, weather and GPS craft, `x` for Starlink.
- **A footer** naming the place on Earth the view is straight above right now, with the view's RA/Dec, field of view, and counts of bright stars and satellites.
- **Light and dark themes** that follow the system. Light is Solarized, with faint stars in violet.
- **`go somewhere else`** for a random part of the sky, a live UTC clock, and `[+] credits` for every data source.

<img alt="Zoomed in on Orion from Earth, with star names and a satellite" src="docs/screenshots/earth-zoomed.png" width="49%" /> <img alt="The sky in the light theme" src="docs/screenshots/earth-light.png" width="49%" />

## Flight

`leave earth` puts you in a low-poly ship in the same 3D space. `return to earth` jumps home.

<img alt="The ship seen from behind in flight, with compass, speedometer and readout" src="docs/screenshots/flight-cruise.png" />

| Control | What it does |
|---|---|
| Mouse | Steer. `Escape` frees the mouse, a click takes it back |
| `W` / `S` | Throttle, four steps. Past zero, `S` brakes, then reverses |
| `A` / `D` | Roll |
| `Shift` | Boost, while held |
| `F` | Mega boost, while held |
| `Space` | Hold to charge, then the ultra mega boost fires |
| Right click | Drift; right click again to slingshot out |
| `X` | Cut the engine |
| `M` | Mute the engine |

- **Momentum.** The ship eases to the speed you ask for, and coasts when you cut the engine.
- **Stars up close** become faceted solids in their own colour, sized by their real radius relative to other stars. The ship slows as it nears one and stops three radii out.
- **Drift.** A right click frees the ship from its course. It keeps going while `W` `A` `S` `D` spin it and the mouse swings the camera around it. `nose` ticks show where it points, and the `course` ring shows where it's headed. A second right click slingshots it out along the nose.
- **Getting around.** A compass points back to Earth with the distance home, a speedometer reads light-years a second, and the readout names the nearest star and the one the nose is pointed at.
- **Sound.** The engine is synthesized in the browser: a rumble that follows thrust, a swell as the ultra mega boost charges, and a boom when it fires.
- **On a phone**, a steering stick sits under the left thumb and a button pad under the right. Dragging the sky steers too.

<img alt="Stopped beside Betelgeuse, drawn as a faceted solid" src="docs/screenshots/flight-star.png" width="49%" /> <img alt="Drifting, with nose and course markers" src="docs/screenshots/flight-drift.png" width="49%" />

<img alt="The ship under mega boost, flames at full length" src="docs/screenshots/flight-boost.png" />

<!-- SCREENSHOT NEEDED: docs/screenshots/flight-outside.png (about 1,000 pc out, looking back at the whole cloud with "Sol" at its heart). Remove the comment marks once it exists.
<img alt="Far from home: the whole catalog as a cloud of stars around Sol" src="docs/screenshots/flight-outside.png" />
-->

<!-- SCREENSHOT NEEDED: docs/screenshots/flight-phone.png (a real phone, held sideways, in flight). Remove the comment marks once it exists.
<img alt="Flight on a phone held sideways, with the stick and button pad" src="docs/screenshots/flight-phone.png" />
-->

## Where the data comes from

| What | Source | Fetched | Needs the internet at runtime |
|---|---|---|---|
| Stars | [Gaia DR4](https://www.cosmos.esa.int/web/gaia/release), from the [ESA Gaia archive](https://gea.esac.esa.int/archive/) | Once, into a file in this repo | No |
| Star names | [IAU Catalog of Star Names](https://www.iau.org/public/themes/naming_stars/) | Once, into a file in this repo | No |
| Satellite orbits | [CelesTrak](https://celestrak.org/) | Every 6 hours, last good copy kept | Yes |
| Place names | [Nominatim](https://nominatim.org/) and [Marine Regions](https://www.marineregions.org/) | On first sight of a spot, then kept for good | Yes, less and less |

- **Stars.** The brightest 289,649 of DR4's ~2 billion sources (everything brighter than G 9.5), in one 5 MB file. DR4 is a fixed release, so no outage upstream can take the sky down.
- **The brightest ones** saturate Gaia. DR4 adds a separate table with 49 of the 51 brightest; their magnitudes are V, from the IAU list. Alpha Centauri isn't in that table, so it isn't in this sky.
- **Real 3D.** Each star sits at its distance from its parallax (`distance = 1000 / parallax` pc), and how bright it looks is worked out on the GPU from the camera's distance. The 9% with no usable parallax sit on a shell 10,000 pc out.
- **Not to scale.** Distances are real. Star sizes are about 20,000 times too big so there's something to see, but they keep their sizes relative to each other. Boost crosses the catalog in about an hour, mega boost in six minutes, ultra mega boost in one.
- **Rendering.** A [three.js](https://threejs.org/) scene, north up and east left. All the stars are one WebGL draw call; labels and satellites are drawn on a 2D canvas over it.

## Where it's going

- More to do in flight, and a deeper catalog so space far from the Sun isn't only giants
- Fainter stars as you zoom in, from the full 2-billion-star catalog (`scripts/fetch_dr4_columns.py` is the first step)
- Star colour from Gaia's `BP-RP`, and names on hover
- The Sun, Moon and planets via [skyfield](https://rhodesmill.org/skyfield/), and satellites shown only while sunlit
- The constellation you're looking at, and a visitor's own sky

The bar to clear is the existing sky-chart sites, which are accurate but static. Same accuracy, but alive.

## Layout

```
backend/            FastAPI (Python, .venv at the repo root)
  main.py           app factory and lifespan
  routes/           endpoints only; validation lives in the Query params
  services/         stars_service.py: catalog in memory, the 3D sky stream, disc selection
                    satellites_service.py: orbital elements from CelesTrak, positions by SGP4
                    places_service.py: names the spot beneath a view, from two geocoders
  cache/            satellites.json: the last elements fetched, per group (gitignored)
                    places.json: every place name looked up so far
  data/             gaia_dr4.csv.gz: ra, dec, mag, plx, bp_rp, hip, name, bright; brightest first
                    IAU-CSN.txt: the IAU star names the build joins in
  scripts/          build_catalog.py: rebuilds the data file from the ESA archive
                    fetch_dr4_columns.py: downloads a few columns of the full 2-billion-star table
frontend/           Vite + React + TypeScript, strict mode
  src/App.tsx       page state, polling, footer and other text
  src/Sky.tsx       the three.js scene: star shader, camera, drag and zoom, labels and satellites
  src/flight.ts     the numbers that set how flying feels (speeds, sizes, distances) and the ship
  src/engine.ts     the engine's sound, synthesized with Web Audio
  src/scan.worker.ts  finds the stars near the ship, on a background thread
  src/astro.ts      coordinates, field-of-view maths, star sizes and colours, formatting
  src/index.css     theme tokens and layout
```

## API

`GET /sky`
: The whole catalog, which is what the page draws. Little-endian float32, five per star, brightest first: `x, y, z` in parsecs from the Sun (`x` at RA 0, `z` at the north celestial pole), absolute magnitude `M`, and Gaia `BP−RP` (0.8 if missing). 5.8 MB, streamed in chunks of 4,000 stars, cacheable for a day. `X-Star-Count` gives the count.

`GET /sky/named`
: The 278 stars with IAU names, as JSON, each with its `index` in `/sky`.

`GET /stars?ra=A&dec=D&radius=R`
: Stars within `radius` degrees (≤ 90, default 50) as streamed JSON: `{center, count, stars: [{ra, dec, mag, hip}]}`, with `name` and `bright` on some. Degrees, epoch 2017.5; `mag` is Gaia G, or V for the bright-table stars. The page doesn't use it.

`GET /satellites?ra=A&dec=D&radius=R`
: Satellites near a point on the sky, as seen from the place on Earth beneath it. Each has a `path` of `[ra, dec]` every `step` seconds, from `past` samples back to 90 seconds ahead, so the page only polls every 30 seconds. About 11,500 satellites from CelesTrak, positions by SGP4, elements refetched every 6 hours and cached in `backend/cache/`. Answers 503 if they've never been fetched.

`GET /place?ra=A&dec=D`
: The place on Earth a point is straight above right now: `{"name": "North Pacific Ocean", "kind": "sea", "lat": 19.47, "lon": -129.0}`, or `null` name and kind. Nominatim names land and Marine Regions names seas, one lookup at a time, snapped to a quarter-degree grid and cached in `backend/cache/places.json`. Set `GEOCODER_USER_AGENT` before deploying, as Nominatim's policy asks.

To rebuild the catalog, or go deeper than magnitude 9.5, run `../.venv/bin/python scripts/build_catalog.py [mag_limit]` from `backend/`.

## Running it

### Containers

```sh
docker compose up --build
```

Then open http://localhost:8080. The backend runs Python and the frontend is a Vite build on nginx, which proxies `/api/` and rate-limits visitors. Satellite elements and place names live in the `backend-cache` volume.

`podman compose` works too, with the podman API socket running: `systemctl --user start podman.socket`.

### On a server

`compose.prod.yaml` adds [Caddy](https://caddyserver.com/) in front for HTTPS. Only Caddy is reachable from outside.

1. Point the domain's `A` (and `AAAA`) record at the server, and the same for `www`.
2. On the server: SSH by key only, open ports 22, 80 and 443 only, turn on automatic security updates, and install Docker.
3. Clone this repo, then:

```sh
SITE_DOMAIN=example.org \
GEOCODER_USER_AGENT="example.org/1.0 (+https://example.org)" \
  docker compose -f compose.prod.yaml up -d --build
```

Both variables are required; a `.env` file beside the compose file saves retyping them. To update: `git pull`, then the same command.

What guards it:

- **Rate limits** in `frontend/nginx.conf`: 5 requests a second to the API, 1 a second for satellites and place names, 6 a minute for the sky download.
- **Read-only**: only `GET` and `HEAD`, and `/docs` is off unless `API_DOCS=1`.
- **Headers**: a strict content security policy, no framing, no referrer, HSTS from Caddy.
- **Containers**: unprivileged users, no Linux capabilities, a read-only backend filesystem apart from its cache, capped logs.
- **Bounded outbound use**: about one geocoder lookup a second, at most 50,000 cached place names, satellite elements every 6 hours.

### Hot reload

```sh
docker compose -f compose.dev.yaml up
```

Same address, with Vite's dev server and `uvicorn --reload` on mounted source. The API docs are at http://localhost:8080/api/docs. Rebuild with `--build` after `backend/requirements.txt` changes. To run it beside the production stack: `PORT=8090 docker compose -f compose.dev.yaml up`.

### Without containers

```sh
# backend, from backend/
../.venv/bin/uvicorn main:app --reload --port 8000

# frontend, from frontend/
npm run dev
```

Vite proxies `/api/*` to port 8000 and strips the prefix, so backend routes don't need `/api`. Backend deps are in `backend/requirements.txt`.

Star data: ESA/Gaia/DPAC, from the ESA Gaia archive. Star names: IAU Working Group on Star Names (CC BY). Satellite orbits: CelesTrak. Place names: © OpenStreetMap contributors (via Nominatim) and Marine Regions (Flanders Marine Institute).
