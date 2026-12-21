# spite
<img width="1917" height="995" alt="image" src="https://github.com/user-attachments/assets/a0fa71a7-58c9-4205-ab1c-24c211db0385" />
<!-- SCREENSHOT: the image above is the opening view (from Earth, dark theme, footer and credits visible).
     Retake it if the page has changed; keep it as the first thing in the README. -->
My personal site is the real night sky, in 3D: 289,649 Gaia stars at their measured distances, twinkling, with the satellites that are crossing right now. Drag to look around, scroll to zoom, or [leave Earth in a ship](#flight) and fly out among them.

Live at [spite.coffee](https://spite.coffee).

<!-- SCREENSHOTS, how to add them: save each as a PNG under docs/screenshots/ with the file name given
     in its placeholder, at a desktop window about 1920 wide unless the placeholder says otherwise.
     Each placeholder below is an HTML comment holding a ready <img> line: remove the comment marks
     around it once the file exists. Placeholders are searchable as "SCREENSHOT NEEDED". -->

## What it shows

- **Stars** from Gaia DR4, drawn as twinkling dots sized and dimmed by magnitude. The whole sky is loaded, streamed in brightest first.
- **Looking around.** Drag to turn in any direction; scroll or pinch to zoom from 75° of sky down to 4°. Zooming in works like magnification: fainter stars come into view. Every movement is eased and zoom speed is capped, so nothing jumps. The view is kept in the address (`#ra=83.8&dec=-5.4&fov=20`), so a spot can be shared.
- **The brightest stars**, the ones too bright for Gaia's normal observing mode, with diffraction spikes and their names.
- **Satellites** moving in real time: `=o=` and a name for stations, bright satellites, science and weather craft and GPS, `x` for Starlink, each trailing a wake of dashes.
- **A footer** that names the place on Earth the view centre is straight above right now, with its coordinates (it slides west 15° an hour), the centre's RA/Dec, how much sky is on screen, and counts of the bright stars and satellites in view.
- **Flight.** `leave earth` puts you in a low-poly ship among the stars, with momentum, three boosts, a drift and an engine you can hear. See [Flight](#flight) below.
- **`go somewhere else`**, which turns the view to a random part of the sky.
- **Light and dark themes** that follow the system. Dark is the night sky; light is Solarized, with faint stars in violet so they survive on paper. The renderer reads the CSS theme every frame, so a theme switch crossfades everything, stars included.
- **A live UTC clock.**
- **Credits** for every data source, behind `[+] credits` above the clock.

Every piece of text sits on a plate of the background colour, so nothing in the sky can make it unreadable.

<!-- SCREENSHOT NEEDED: docs/screenshots/earth-zoomed.png
     From Earth, dark theme, zoomed in (scroll to roughly 20 degrees of sky) on a recognisable patch such as Orion: named bright stars with their spikes and, if one is passing, a satellite with its wake of dashes.
     When the file is in place, delete this comment and the one closing below, leaving the <img> line.
<img alt="Zoomed in on Orion from Earth, with star names and a satellite crossing" src="docs/screenshots/earth-zoomed.png" />
-->

<!-- SCREENSHOT NEEDED: docs/screenshots/earth-light.png
     From Earth in the light (Solarized) theme, default zoom, footer visible. Shows the violet faint stars.
     When the file is in place, delete this comment and the one closing below, leaving the <img> line.
<img alt="The same sky in the light theme" src="docs/screenshots/earth-light.png" />
-->

## Flight

`leave earth` puts you in a low-poly ship in the same 3D space, and `return to earth` jumps home.

<!-- SCREENSHOT NEEDED: docs/screenshots/flight-cruise.png
     Just after leaving Earth, at full throttle or boost: the ship from behind with its engine flames lit, the compass and speedometer at the top, the readout and key list bottom left, a few named stars in view. This is the main flight picture.
     When the file is in place, delete this comment and the one closing below, leaving the <img> line.
<img alt="The ship seen from behind in flight, with compass, speedometer and readout" src="docs/screenshots/flight-cruise.png" />
-->

| Control | What it does |
|---|---|
| Mouse | Steers. It is captured while flying; `Escape` frees it, a click takes it back |
| `W` / `S` | Throttle up and down, four steps. Past zero, `S` brakes and then reverses, as fast as forwards |
| `A` / `D` | Roll |
| `Shift` | Boost, while held |
| `F` | Mega boost, while held |
| `Space` | Hold to gather power, then the ultra mega boost fires |
| Right click | Drift; right click again to slingshot out |
| `X` | Cut the engine |
| `M` | Mute the engine's sound (also the button in the corner) |

- **Momentum.** The engine pulls the ship towards the speed asked for; cut it and the ship coasts on, slowly losing way.
- **Stars up close.** A star you get near becomes a faceted solid in its own colour, sized by its real radius relative to other stars. The ship is slowed as it nears one, so that you arrive at it, and stops three radii out with the whole star in view.

<!-- SCREENSHOT NEEDED: docs/screenshots/flight-star.png
     Stopped at a big, colourful star, ideally Betelgeuse (orange) or Sirius (blue-white): the faceted body filling a good part of the screen, the ship in front of it, the readout saying "near <name>". Fly at it and let the ship come to rest.
     When the file is in place, delete this comment and the one closing below, leaving the <img> line.
<img alt="Stopped beside a giant star drawn as a faceted solid" src="docs/screenshots/flight-star.png" />
-->

- **Drift.** A right click cuts the engine and frees the ship from its course. It carries on the way it was going while `W` `A` `S` `D` spin it (the spin has momentum too) and the mouse swings the camera around it. Ticks marked `nose` show where it points and a ring marked `course` where it is still going. A second right click slingshots it out along the nose, faster the more speed it carried in.

<!-- SCREENSHOT NEEDED: docs/screenshots/flight-drift.png
     Mid-drift (right click while moving fast), camera swung round so the ship is seen from the side or front, mid-screen, with both the "nose" ticks and the "course" ring visible and the readout showing the drift bar.
     When the file is in place, delete this comment and the one closing below, leaving the <img> line.
<img alt="Drifting: the ship seen from the side, with nose and course markers" src="docs/screenshots/flight-drift.png" />
-->

- **Getting around.** A compass along the top points back to Earth and gives the distance home. Under it, a speedometer in light-years a second. The readout names the nearest star and the named star the nose is pointed at.
- **Sound.** The engine is synthesized in the browser, with no audio files: a rumble that follows thrust, a swell as the ultra mega boost gathers, and a boom when it or a slingshot lets go.

<!-- SCREENSHOT NEEDED: docs/screenshots/flight-boost.png
     Under mega or ultra mega boost (hold F, or hold Space until it fires): long flames, wingtip streaks, the speedometer near the top of its scale and the readout showing the boost.
     When the file is in place, delete this comment and the one closing below, leaving the <img> line.
<img alt="The ship under ultra mega boost, flames at full length" src="docs/screenshots/flight-boost.png" />
-->

<!-- SCREENSHOT NEEDED: docs/screenshots/flight-outside.png
     From far outside the cloud of catalog stars (about 1,000 parsecs out or more), looking back so the whole cloud is in view with the "Sol" label at its heart. A drift lets the camera turn to frame it without changing course. The compass should show the distance home.
     When the file is in place, delete this comment and the one closing below, leaving the <img> line.
<img alt="Far from home: the whole catalog as a cloud of stars around Sol" src="docs/screenshots/flight-outside.png" />
-->

- **On a phone.** A steering stick sits under the left thumb and a pad of buttons under the right: throttle, cut, drift, sound, and the three boosts as hold-buttons. A drag on the sky steers too. It works upright; sideways has more room.

<!-- SCREENSHOT NEEDED: docs/screenshots/flight-phone.png
     On a phone, held sideways, in flight: the stick bottom left, the button pad bottom right, the ship between them. A real phone screenshot, not a narrowed desktop window (the touch controls only appear on a touch device). An upright one beside it is welcome as docs/screenshots/flight-phone-upright.png.
     When the file is in place, delete this comment and the one closing below, leaving the <img> line.
<img alt="Flight on a phone held sideways, with the stick and button pad" src="docs/screenshots/flight-phone.png" />
-->

## Where the data comes from

| What | Source | Fetched | Needs the internet at runtime |
|---|---|---|---|
| Stars | [Gaia DR4](https://www.cosmos.esa.int/web/gaia/release), from the [ESA Gaia archive](https://gea.esac.esa.int/archive/) | Once, into a file in this repo | No |
| Star names | [IAU Catalog of Star Names](https://www.iau.org/public/themes/naming_stars/) | Once, into a file in this repo | No |
| Satellite orbits | [CelesTrak](https://celestrak.org/) | Every 6 hours, last good copy kept | Yes |
| Place names | [Nominatim](https://nominatim.org/) and [Marine Regions](https://www.marineregions.org/) | On first sight of a spot, then kept for good | Yes, less and less |

**Stars.** DR4 (December 2026) has about 2 billion sources. The site carries the brightest 289,649, everything brighter than G magnitude 9.5 over the whole sky, as one 5 MB file. DR4 is a fixed release, so nothing is fetched at runtime and no outage upstream can take the sky down. The first version of this site read CDS's HiPS tiles of DR3 live; that service went dark in late 2026, which is why the stars are now a file.

**The bright ones.** Gaia was built for faint stars, and the brightest in the sky saturate it. DR4 is the first release to include them: a separate table holds 49 of the 51 brightest, measured in a special observing mode added after launch. They are here as 48 dots (the two components of Acrux share one). That table has positions but no brightness, so their magnitudes are V from the IAU list, which also names another 230 stars in the file. Alpha Centauri is not in the table, so it is not in this sky.

**The space.** The stars are not painted on a sphere. Each sits at its real position in parsecs from the Sun, from its Gaia parallax (`distance = 1000 / parallax`), and carries its absolute magnitude; how bright it looks is worked out on the GPU from how far the camera is from it. From Earth the camera sits at the Sun, where that gives exactly the sky seen from Earth; in flight it goes wherever the ship does. The 9% of stars with no usable parallax are placed on a shell 10,000 parsecs out, where they look right from here and stay put.

**Flight, and what is not to scale.** Distances between stars are real. Star sizes are not: the Sun is drawn 0.0005 parsecs in radius, about 20,000 times too big, because at true size there would be nothing to see. Sizes relative to each other are kept, estimated from each star's brightness and colour, so a supergiant is hundreds of times the Sun. Speeds are a design choice too: boost crosses the catalog (10,000 parsecs) in about an hour, the mega boost in six minutes and the ultra mega boost in one. The Sun is not in Gaia's catalog, so it is added by hand, and for stars Gaia gives no distance or colour (mostly the brightest), Hipparcos's are used.

**The view.** A perspective camera in a [three.js](https://threejs.org/) scene, north up and east to the left, as the sky looks from the ground. All the stars are one WebGL draw call; labels and satellites are text on a 2D canvas laid over it.

## Where it's going

In rough order:

- More to do in flight: things to find at the stars, and a deeper catalog so that space far from the Sun is not only giants
- Fainter stars as you zoom in, served from the full 2-billion-star catalog (`scripts/fetch_dr4_columns.py` is the first step: it downloads the handful of columns needed)
- Star colour from Gaia's `BP-RP` index, and names on hover; both already reach the page
- The Sun, Moon and planets, computed with [skyfield](https://rhodesmill.org/skyfield/), and satellites shown only while sunlit, as real passes are
- The constellation the view is in, and a visitor's own sky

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
: The whole catalog as points in space, which is what the page draws. Binary: little-endian float32, five per star, brightest first (as seen from the Sun):

| Floats | Meaning |
|---|---|
| `x, y, z` | Position in parsecs from the Sun. `x` points at RA 0, `z` at the north celestial pole |
| `M` | Absolute magnitude. Apparent magnitude from a distance `d` is `M + 5·log10(d) − 5` |
| `colour` | Gaia `BP−RP`; 0.8 where it is missing |

5.8 MB, streamed in chunks of 4,000 stars so a client can draw the bright ones while the rest arrive. `X-Star-Count` gives the number of stars. It never changes between deploys, so it is served cacheable for a day.

`GET /sky/named`
: The 278 stars with IAU names, as JSON in the shape below, for labels. Each also carries `index`, its position in `GET /sky`.

`GET /stars?ra=A&dec=D&radius=R`
: Stars within `radius` degrees (≤ 90, default 50) of a point on the sky, as JSON. The page does not use this; it is the readable form of the catalog. 50° is ~47,000 stars.

```json
{
  "center": { "ra": 45.0, "dec": 19.47 },
  "count": 47137,
  "stars": [ { "ra": 44.93, "dec": 8.91, "mag": 4.66, "hip": 13954 } ]
}
```

`ra`/`dec` in degrees (epoch 2017.5), `mag` is Gaia G magnitude (smaller is brighter), `hip` is the Hipparcos id or `null`. `count` is how many stars follow. A few hundred stars also carry `"name"`, and the bright-table stars `"bright": true`; for those, `mag` is V.

The response is streamed: one JSON document sent in chunks of 4,000 stars, brightest first, so the server never holds a whole response in memory.

`GET /satellites?ra=A&dec=D&radius=R`
: Satellites passing within `radius` degrees of a point on the sky, as seen from the place on Earth directly beneath it (the one the footer names). A satellite is close, so unlike a star its place in the sky depends on where you stand.

```json
{
  "time": 1797829942.69,
  "step": 2.0,
  "past": 10,
  "elements_age": 493,
  "satellites": [ { "id": 25544, "name": "ISS (ZARYA)", "group": "stations", "range": 431, "path": [ [68.41, -5.11] ] } ]
}
```

Each `path` is the satellite's `[ra, dec]` every `step` seconds, from `past` samples before `time` to 90 seconds after it, so the page can animate smoothly and only poll every 30 seconds. `range` is km from the observer.

Orbits come from [CelesTrak](https://celestrak.org/), free and keyless, as orbital elements: six groups, about 11,500 satellites, most of them Starlink. Positions are computed here with SGP4 and agree with skyfield's to 0.0001°. Elements are refetched every 6 hours, per group, and the last good copy is kept in `backend/cache/`: CelesTrak answers 403 to a repeat download of unchanged data, and a prediction only drifts slowly as its elements age. So unlike the stars, this part needs the backend to reach the internet. If it never has, the endpoint answers 503 and the page simply shows no satellites.

`GET /place?ra=A&dec=D`
: The name of the place on Earth that a point on the sky is straight above right now: `{"name": "North Pacific Ocean", "kind": "sea", "lat": 19.47, "lon": -129.0}`. `name` and `kind` are `null` if it could not be named.

Two free, keyless services answer between them: [Nominatim](https://nominatim.org/) (OpenStreetMap) names the land, as town or county, region and country, and [Marine Regions](https://www.marineregions.org/) names the seas and oceans it has nothing for. The spot is snapped to a quarter-degree grid, which in longitude is a minute of the sky's drift. A spot nobody has looked from before takes a few seconds to name, and only one lookup runs at a time; the page shows a spinner and asks again. Each answer is kept in `backend/cache/places.json` for good, so the services are asked less the longer this runs. Nominatim's policy wants an identifying User-Agent and at most a request a second; set `GEOCODER_USER_AGENT` to the site's name before deploying.

The catalog loads into memory at startup (about a second). To rebuild it, or to go deeper than magnitude 9.5, run `../.venv/bin/python scripts/build_catalog.py [mag_limit]` from `backend/`.

## Running it

### Containers

```sh
docker compose up --build
```

Then open http://localhost:8080. Two containers: the backend (Python, from `backend/requirements.txt`) and the frontend (a Vite build served by nginx, which also proxies `/api/` to the backend and limits how fast any one visitor can ask). The star catalog is baked into the backend image; fetched satellite elements and place names live in the `backend-cache` volume. Both containers run as unprivileged users.

`podman compose` works the same way; it needs the podman API socket: `systemctl --user start podman.socket` (or `enable --now` to keep it).

### On a server

`compose.prod.yaml` is the same two containers with [Caddy](https://caddyserver.com/) in front, which gets and renews an HTTPS certificate by itself. Only Caddy is reachable from outside.

1. Point the domain's `A` record (and `AAAA`, if the server has IPv6) at the server, and the same for `www`.
2. On the server: allow SSH by key only, open ports 22, 80 and 443 and nothing else, turn on automatic security updates, and install Docker.
3. Clone this repo, then:

```sh
SITE_DOMAIN=example.org \
GEOCODER_USER_AGENT="example.org/1.0 (+https://example.org)" \
  docker compose -f compose.prod.yaml up -d --build
```

Both variables are required. `GEOCODER_USER_AGENT` is how the site identifies itself to Nominatim, whose [usage policy](https://operations.osmfoundation.org/policies/nominatim/) asks for that. Put them in a `.env` file beside the compose file to avoid retyping them. To update: `git pull`, then the same command.

What guards it:

- **Rate limits per visitor**, in `frontend/nginx.conf`: 5 requests a second to the API overall, 1 a second for satellites and for place names, 6 a minute for the sky download. Over the limit is a `429`, which the page rides out.
- **Read-only site**: only `GET` and `HEAD` are accepted, and the backend's `/docs` is off unless `API_DOCS=1`.
- **Headers**: a content security policy that allows only the site's own files, no framing, no referrer, and HSTS from Caddy.
- **Containers**: unprivileged users, no Linux capabilities, a read-only filesystem for the backend apart from its cache, and capped logs.
- **Bounded outbound use**: one geocoder lookup at a time, about one a second, with at most 50,000 remembered place names; satellite elements every 6 hours.

### Containers with hot reload

```sh
docker compose -f compose.dev.yaml up
```

Same address, http://localhost:8080, but the source is mounted into the containers: the frontend runs Vite's dev server, which swaps an edited module into the open page, and the backend runs `uvicorn --reload`, which restarts when a Python file changes. The backend's interactive docs are at http://localhost:8080/api/docs in this stack. No rebuild, except with `--build` after `backend/requirements.txt` changes. Stop the production stack first, or run this one beside it with `PORT=8090 docker compose -f compose.dev.yaml up`.

### For development

Backend deps are in `backend/requirements.txt`.

Two terminals.

```sh
# backend, from backend/
../.venv/bin/uvicorn main:app --reload --port 8000

# frontend, from frontend/
npm run dev
```

The Vite dev server proxies `/api/*` to the backend on port 8000 and strips the prefix, so `fetch('/api/sky')` reaches the backend's `/sky`. Backend routes don't need an `/api` prefix.

Star data: ESA/Gaia/DPAC, from the ESA Gaia archive. Star names: IAU Working Group on Star Names (CC BY). Satellite orbits: CelesTrak. Place names: © OpenStreetMap contributors (via Nominatim) and Marine Regions (Flanders Marine Institute).
