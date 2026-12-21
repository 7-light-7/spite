# spite
<img width="1917" height="995" alt="image" src="https://github.com/user-attachments/assets/a0fa71a7-58c9-4205-ab1c-24c211db0385" />
My personal site, is a patch of the real night sky: thousands of Gaia stars, twinkling, at scale.

## The idea
The backend serves star catalog data for a region of sky; the frontend draws it.

Stars come from [Gaia DR4](https://www.cosmos.esa.int/web/gaia/release) (December 2026), about 2 billion of them. The site carries its own copy of the brightest 289,649 (everything brighter than G magnitude 9.5, whole sky) as one 5 MB file, pulled once from the [ESA Gaia archive](https://gea.esac.esa.int/archive/). DR4 is a fixed release, so nothing is fetched at runtime and no upstream outage can take the sky down. (The first version read CDS's HiPS catalog tiles of DR3 live; that service went dark in late 2026.)

Gaia was built for faint stars, and the brightest ones in the sky saturate it. DR4 is the first release to include them: a separate bright-star table holds 49 of the 51 brightest, measured in a special observing mode added after launch. They are in the catalog here (48 dots; the two components of Acrux share one), drawn with diffraction spikes and their names. That table has positions but no brightness, so their magnitudes are V from the [IAU Catalog of Star Names](https://www.iau.org/public/themes/naming_stars/), which also names another 230 stars in the file. Alpha Centauri is not in the table, so it is not in this sky.

Locations are still HEALPix tiles: the sky split into 12 base tiles, each splitting into 4 per level of detail.

The home page shows one region at a time. The view is a stereographic projection (Stellarium's default) centred on a tile, drawn so that ~42° of sky fits the short edge of the window. Stars are dots sized by magnitude, each with its own slow flicker. There's no zoom: a bigger window just fetches more sky around the same centre, cropped at the screen edges, so what you see is an accurate model of that section of space at that view angle.

Done so far:

- Gaia stars rendered as twinkling dots, sized and dimmed by magnitude
- The stars too bright for Gaia's normal mode, with spikes and names, and a count of them in the footer
- `go somewhere else`: jumps to a random one of the 48 level-1 tiles
- System light/dark theme. Dark is the night sky; light is Solarized, with faint stars in violet so they survive on paper. The canvas reads the CSS theme every frame, so a theme switch crossfades everything, stars included
- Footer: where on Earth the view centre is straight overhead right now (it moves west 15° an hour), the centre's RA/Dec, and how many degrees of sky are on screen
- A live UTC clock

Ideas, in no particular order:

- Hover a star to see its name (278 stars in the file already carry their IAU name; only the bright-table ones are labelled so far)
- Constellation name for the view centre: `astropy`'s `SkyCoord.get_constellation()` does it offline and is already installed
- Star colour from Gaia's `BP-RP` index (in the data file as `bp_rp`, not served yet)
- Looking around, zoom, and eventually flying: the file has parallaxes (`plx`) for 91% of its stars, which is what a 3D position needs
- The Sun, Moon and planets, computed with [skyfield](https://rhodesmill.org/skyfield/)
- A visitor's own sky, from their IP

The bar to clear is the existing sky-chart sites, which are accurate but static. Same accuracy, but alive.

## Layout

```
backend/            FastAPI (Python, .venv at the repo root)
  main.py           app factory and lifespan
  routes/           endpoints only; validation lives in the Query params
  services/         stars_service.py: catalog in memory, disc selection, streaming
  data/             gaia_dr4.csv.gz: ra, dec, mag, plx, bp_rp, hip, name, bright; brightest first
                    IAU-CSN.txt: the IAU star names the build joins in
  scripts/          build_catalog.py: rebuilds the data file from the ESA archive
                    fetch_dr4_columns.py: downloads a few columns of the full 2-billion-star table
frontend/           Vite + React + TypeScript, strict mode
  src/App.tsx       projection, canvas renderer, controls
  src/index.css     theme tokens and layout
```

## API

`GET /stars?pixel=N&radius=R`
: Stars within `radius` degrees (≤ 90, default 50) of the centre of level-1 tile `N` (0–47). 50° is ~47,000 stars.

`GET /stars/random?avoid=N&radius=R`
: Same, for a random tile other than `N`.

Both return:

```json
{
  "pixel": 0,
  "tiles": 48,
  "center": { "ra": 45.0, "dec": 19.47 },
  "count": 47138,
  "stars": [ { "ra": 44.93, "dec": 8.91, "mag": 4.66, "hip": 13954 } ]
}
```

`ra`/`dec` in degrees (epoch 2017.5), `mag` is Gaia G magnitude (smaller is brighter), `hip` is the Hipparcos id or `null`. `count` is how many stars follow. A few hundred stars also carry `"name"`, and the bright-table stars `"bright": true`; for those, `mag` is V.

The response is streamed: one JSON document sent in chunks of 4,000 stars, brightest first, so the server never holds a whole response in memory and a client that reads incrementally gets the bright stars first. A 50° disc is 2.5 MB and takes ~40 ms.

The catalog loads into memory at startup (about a second). To rebuild it, or to go deeper than magnitude 9.5, run `../.venv/bin/python scripts/build_catalog.py [mag_limit]` from `backend/`.

## Running it

### Containers

```sh
podman compose up --build
```

Then open http://localhost:8080. Two containers: the backend (Python, from `backend/requirements.txt`) and the frontend (a Vite build served by nginx, which also proxies `/api/` to the backend and gzips the star JSON). The star catalog is baked into the backend image. `docker compose` works the same way.

`podman compose` needs the podman API socket: `systemctl --user start podman.socket` (or `enable --now` to keep it).

### For development

Backend deps are in `backend/requirements.txt` (`healpy` brings `numpy` and `astropy`).

Two terminals.

```sh
# backend, from backend/
../.venv/bin/uvicorn main:app --reload --port 8000

# frontend, from frontend/
npm run dev
```

The Vite dev server proxies `/api/*` to the backend on port 8000 and strips the prefix, so `fetch('/api/stars')` reaches the backend's `/stars`. Backend routes don't need an `/api` prefix.

Star data: ESA/Gaia/DPAC, from the ESA Gaia archive. Star names: IAU Working Group on Star Names (CC BY).
