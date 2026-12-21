"""Rebuild data/gaia_dr4.csv.gz from the ESA Gaia archive.

Run from backend/:  ../.venv/bin/python scripts/build_catalog.py [mag_limit]
                or:  ../.venv/bin/python scripts/build_catalog.py --refill
                     (keeps the stars in the file; only fills in missing distances)

The result is committed, so the site never depends on the archive being up;
this script is only for regenerating it (say, with a deeper magnitude limit).
Gaia DR4 is a fixed release: the same queries always return the same stars.

Four things are merged:

- every gaia_source star brighter than the magnitude limit;
- Gaia's bright-star table: the handful of stars too bright for the normal
  pipeline, measured in a special observing mode. It has positions but no
  magnitudes, so those come from the IAU list below;
- names from the IAU Catalog of Star Names (data/IAU-CSN.txt), joined on
  Hipparcos id. DR4 has no Hipparcos cross-match of its own, so ids come by
  way of its DR3 neighbourhood table and DR3's cross-match;
- parallaxes and colours from Hipparcos (the 2007 reduction) for stars Gaia
  gives none. Those are mostly the bright ones: without this Sirius, Arcturus
  and Rigel would have no distance, and nothing could fly to them.
"""

import csv
import gzip
import io
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from http.client import HTTPResponse
from pathlib import Path
from typing import cast

TAP_ASYNC: str = "https://gea.esac.esa.int/tap-server/tap/async"
# The archive silently truncates at 50,000 rows unless MAXREC says otherwise, and
# its sync endpoint silently truncates at about a minute; hence async, and a count check
MAX_ROWS: int = 3_000_000
DEFAULT_MAG_LIMIT: float = 9.5
DATA_DIR: Path = Path(__file__).resolve().parent.parent / "data"
OUTPUT: Path = DATA_DIR / "gaia_dr4.csv.gz"
NAMES: Path = DATA_DIR / "IAU-CSN.txt"

STARS_QUERY: str = """
SELECT source_id, ROUND(ra, 5) AS ra, ROUND(dec, 5) AS dec, ROUND(phot_g_mean_mag, 3) AS mag,
       ROUND(parallax, 3) AS plx, ROUND(bp_rp, 3) AS bp_rp
FROM gaiadr4.gaia_source WHERE phot_g_mean_mag < {mag_limit}
"""
COUNT_QUERY: str = "SELECT COUNT(*) AS n FROM gaiadr4.gaia_source WHERE phot_g_mean_mag < {mag_limit}"
HIP_QUERY: str = """
SELECT n.source_id, h.original_ext_source_id AS hip
FROM gaiadr3.hipparcos2_best_neighbour AS h
JOIN gaiadr4.dr3_neighbourhood AS n ON n.dr3_source_id = h.source_id
WHERE n.probable_match = 'true'
"""
# Where the bright-star solution has no parallax, the matched main-table source may
BRIGHT_QUERY: str = """
SELECT b.matched_source_id, ROUND(b.ra, 5) AS ra, ROUND(b.dec, 5) AS dec,
       ROUND(b.parallax, 3) AS plx, ROUND(g.parallax, 3) AS main_plx, ROUND(g.bp_rp, 3) AS bp_rp
FROM gaiadr4.bright_source_astrometry AS b
LEFT JOIN gaiadr4.gaia_source AS g ON g.source_id = b.matched_source_id
"""

# A bright-table star is given the IAU name within this many arcseconds. The IAU
# positions are J2000 and Gaia's are 2017.5, and Arcturus alone has moved 40" since
NAME_MATCH_ARCSEC: float = 120
# Bright-table stars the IAU list has no entry for: (ra, dec) -> (name, V magnitude, HIP)
UNNAMED_BRIGHT: dict[tuple[float, float], tuple[str, float, int]] = {
    (122.38308, -47.33654): ("γ² Velorum", 1.83, 39953),
}


@dataclass(frozen=True)
class Named:
    """One row of the IAU Catalog of Star Names"""

    name: str
    mag: float
    hip: int  # 0 for none
    ra: float
    dec: float


def get(url: str, data: bytes | None = None) -> tuple[str, str]:
    """Body and final URL (after redirects) of a GET, or a POST when given a form"""
    request: urllib.request.Request = urllib.request.Request(url, data=data)
    with cast(HTTPResponse, urllib.request.urlopen(request, timeout=600)) as response:
        return response.read().decode(), response.url


def query(adql: str) -> list[dict[str, str]]:
    """Run one ADQL query as an async job and return its rows"""
    form: bytes = urllib.parse.urlencode({
        "REQUEST": "doQuery",
        "LANG": "ADQL",
        "FORMAT": "csv",
        "MAXREC": str(MAX_ROWS),
        "PHASE": "RUN",
        "QUERY": adql,
    }).encode()
    _, job = get(TAP_ASYNC, form)  # the archive redirects to the new job
    phase: str = ""
    for _ in range(360):
        phase = get(f"{job}/phase")[0].strip()
        if phase in ("COMPLETED", "ERROR", "ABORTED"):
            break
        time.sleep(5)
    if phase != "COMPLETED":
        raise SystemExit(f"Archive job ended as {phase or 'unfinished'}; its record says why: {job}")
    rows: list[dict[str, str]] = list(csv.DictReader(io.StringIO(get(f"{job}/results/result")[0])))
    if len(rows) >= MAX_ROWS:
        raise SystemExit(f"Hit the {MAX_ROWS:,} row cap; raise MAX_ROWS or lower the magnitude limit")
    return rows


def read_names() -> list[Named]:
    """Parse the IAU list: fixed-width names, then columns counted back from the date"""
    tail: re.Pattern[str] = re.compile(
        r"(-?\d+\.\d+)\s+\S\s+(\d+|_)\s+(?:\d+|_)\s+(-?\d+\.\d+)\s+(-?\d+\.\d+)\s+\d{4}-\d{2}-\d{2}"
    )
    names: list[Named] = []
    for line in NAMES.read_text(encoding="utf-8").splitlines():
        match: re.Match[str] | None = None if line[:1] in ("#", "$", "") else tail.search(line)
        if match is None:
            continue
        mag, hip, ra, dec = match.groups()
        names.append(Named(line[18:36].strip(), float(mag), 0 if hip == "_" else int(hip), float(ra), float(dec)))
    return names


def separation(ra1: float, dec1: float, ra2: float, dec2: float) -> float:
    """Angle between two positions, arcseconds; all in degrees"""
    d1, d2, dra = math.radians(dec1), math.radians(dec2), math.radians(ra1 - ra2)
    cosine: float = math.sin(d1) * math.sin(d2) + math.cos(d1) * math.cos(d2) * math.cos(dra)
    return math.degrees(math.acos(max(-1.0, min(1.0, cosine)))) * 3600


def bright_rows(names: list[Named]) -> tuple[list[list[str]], set[str]]:
    """Output rows for the bright-star table, and the main-table source ids they replace"""
    rows: dict[tuple[str, str], list[str]] = {}
    replaced: set[str] = set()
    for star in query(BRIGHT_QUERY):
        replaced.add(star["matched_source_id"])
        ra, dec = float(star["ra"]), float(star["dec"])
        nearest: Named = min(names, key=lambda n: separation(ra, dec, n.ra, n.dec))
        if separation(ra, dec, nearest.ra, nearest.dec) <= NAME_MATCH_ARCSEC:
            name, mag, hip = nearest.name, nearest.mag, nearest.hip
        elif (ra, dec) in UNNAMED_BRIGHT:
            name, mag, hip = UNNAMED_BRIGHT[(ra, dec)]
        else:
            raise SystemExit(f"No name or magnitude for the bright-table star at {ra}, {dec}; add it to UNNAMED_BRIGHT")
        # The two components of a close pair (Acrux) share a position; one dot is enough
        _ = rows.setdefault(
            (star["ra"], star["dec"]),
            [star["ra"], star["dec"], f"{mag:g}", star["plx"] or star["main_plx"], star["bp_rp"], str(hip or ""), name, "1"],
        )
    return list(rows.values()), replaced


HIPPARCOS_QUERY: str = "SELECT hip, plx, b_v FROM public.hipparcos_newreduction"
HEADER: list[str] = ["ra", "dec", "mag", "plx", "bp_rp", "hip", "name", "bright"]
PLX, COLOUR, HIP = HEADER.index("plx"), HEADER.index("bp_rp"), HEADER.index("hip")


def fill_parallaxes(rows: list[list[str]]) -> int:
    """Give Hipparcos's parallax, and its colour, to every row that has a Hipparcos id
    but lacks one of its own; returns how many parallaxes were filled"""
    measured: dict[str, dict[str, str]] = {row["hip"]: row for row in query(HIPPARCOS_QUERY)}
    filled: int = 0
    for row in rows:
        star: dict[str, str] | None = measured.get(row[HIP])
        if star is None:
            continue
        if not row[PLX] and star["plx"] and float(star["plx"]) > 0:
            row[PLX] = f"{float(star['plx']):g}"
            filled += 1
        if not row[COLOUR] and star["b_v"]:
            # Hipparcos measured B-V; Gaia's BP-RP runs about a quarter wider. Close enough
            # to tell a red giant from a blue one, which is all the colour is used for.
            row[COLOUR] = f"{1.25 * float(star['b_v']) + 0.02:.3f}"
    return filled


def write(rows: list[list[str]]) -> None:
    tmp: Path = OUTPUT.with_suffix(".tmp")
    # mtime=0 keeps the bytes identical between runs, so git sees no change
    with gzip.GzipFile(tmp, "wb", mtime=0) as raw, io.TextIOWrapper(raw, newline="", encoding="utf-8") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(HEADER)
        writer.writerows(rows)
    _ = tmp.replace(OUTPUT)


def refill() -> None:
    """Fill missing parallaxes in the file as it stands, without asking the archive for the stars again"""
    with gzip.open(OUTPUT, "rt", newline="", encoding="utf-8") as file:
        reader = csv.reader(file)
        if next(reader) != HEADER:
            raise SystemExit(f"{OUTPUT} does not have the columns this script writes")
        rows: list[list[str]] = list(reader)
    filled: int = fill_parallaxes(rows)
    write(rows)
    print(f"{filled:,} parallaxes filled in from Hipparcos; {sum(1 for r in rows if r[PLX]):,} of {len(rows):,} now have one")


def main() -> None:
    if sys.argv[1:] == ["--refill"]:
        return refill()
    mag_limit: float = float(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_MAG_LIMIT
    names: list[Named] = read_names()
    name_of: dict[str, str] = {str(n.hip): n.name for n in names if n.hip}

    bright, replaced = bright_rows(names)
    stars: list[dict[str, str]] = query(STARS_QUERY.format(mag_limit=mag_limit))
    expected: int = int(query(COUNT_QUERY.format(mag_limit=mag_limit))[0]["n"])
    if len(stars) != expected:
        raise SystemExit(f"Got {len(stars):,} stars but the archive counts {expected:,}; the result was cut short")
    hip_of: dict[str, str] = {row["source_id"]: row["hip"] for row in query(HIP_QUERY)}

    rows: list[list[str]] = list(bright)
    for star in stars:
        if star["source_id"] in replaced:
            continue
        hip: str = hip_of.get(star["source_id"], "")
        rows.append([star["ra"], star["dec"], star["mag"], star["plx"], star["bp_rp"], hip, name_of.get(hip, ""), ""])
    # Brightest first, so every response the backend streams is brightest first too
    rows.sort(key=lambda row: float(row[2]))
    filled: int = fill_parallaxes(rows)
    write(rows)
    print(
        f"{len(rows):,} stars brighter than G={mag_limit:g} -> {OUTPUT}\n"
        + f"  {len(bright)} from the bright-star table, {sum(1 for r in rows if r[5]):,} with a Hipparcos id, "
        + f"{sum(1 for r in rows if r[6])} named, {sum(1 for r in rows if r[3]):,} with a parallax ({filled:,} of them from Hipparcos)"
    )


if __name__ == "__main__":
    main()
