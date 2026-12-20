"""Rebuild data/gaia_dr3.csv.gz from the ESA Gaia archive.

Run from backend/:  ../.venv/bin/python scripts/build_catalog.py [mag_limit]

The result is committed, so the site never depends on the archive being up;
this script is only for regenerating it (say, with a deeper magnitude limit).
Gaia DR3 is a fixed release: the same query always returns the same stars.
"""

import csv
import gzip
import io
import sys
import urllib.parse
import urllib.request
from http.client import HTTPResponse
from pathlib import Path
from typing import cast

TAP_SYNC: str = "https://gea.esac.esa.int/tap-server/tap/sync"
# The archive silently truncates at 50,000 rows unless MAXREC says otherwise
MAX_ROWS: int = 3_000_000
DEFAULT_MAG_LIMIT: float = 9.5
OUTPUT: Path = Path(__file__).resolve().parent.parent / "data" / "gaia_dr3.csv.gz"

# Hipparcos ids live in a separate cross-match table
QUERY: str = """
SELECT ROUND(g.ra, 5) AS ra, ROUND(g.dec, 5) AS dec,
       ROUND(g.phot_g_mean_mag, 3) AS mag, h.original_ext_source_id AS hip
FROM gaiadr3.gaia_source AS g
LEFT JOIN gaiadr3.hipparcos2_best_neighbour AS h ON g.source_id = h.source_id
WHERE g.phot_g_mean_mag < {mag_limit}
"""


def fetch(mag_limit: float) -> list[dict[str, str]]:
    form: bytes = urllib.parse.urlencode({
        "REQUEST": "doQuery",
        "LANG": "ADQL",
        "FORMAT": "csv",
        "MAXREC": str(MAX_ROWS),
        "QUERY": QUERY.format(mag_limit=mag_limit),
    }).encode()
    request: urllib.request.Request = urllib.request.Request(TAP_SYNC, data=form)
    with cast(HTTPResponse, urllib.request.urlopen(request, timeout=600)) as response:
        text: str = response.read().decode()
    rows: list[dict[str, str]] = list(csv.DictReader(io.StringIO(text)))
    if not rows or set(rows[0]) != {"ra", "dec", "mag", "hip"}:
        raise SystemExit(f"Unexpected response from the archive: {text[:300]!r}")
    if len(rows) >= MAX_ROWS:
        raise SystemExit(f"Hit the {MAX_ROWS:,} row cap; raise MAX_ROWS or lower the magnitude limit")
    return rows


def main() -> None:
    mag_limit: float = float(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_MAG_LIMIT
    rows: list[dict[str, str]] = fetch(mag_limit)
    # Brightest first, so every response the backend streams is brightest first too
    rows.sort(key=lambda row: float(row["mag"]))

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    tmp: Path = OUTPUT.with_suffix(".tmp")
    # mtime=0 keeps the bytes identical between runs, so git sees no change
    with gzip.GzipFile(tmp, "wb", mtime=0) as raw, io.TextIOWrapper(raw, newline="") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(["ra", "dec", "mag", "hip"])
        writer.writerows([row["ra"], row["dec"], row["mag"], row["hip"]] for row in rows)
    _ = tmp.replace(OUTPUT)
    with_hip: int = sum(1 for row in rows if row["hip"])
    print(f"{len(rows):,} stars brighter than G={mag_limit:g} ({with_hip:,} with a Hipparcos id) -> {OUTPUT}")


if __name__ == "__main__":
    main()
