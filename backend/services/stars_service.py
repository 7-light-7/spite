import csv
import gzip
import json
import logging
import math
from collections.abc import Iterator
from dataclasses import dataclass
from logging import Logger
from pathlib import Path
from typing import cast

import numpy as np
from models.dtos.star import Star
from numpy.typing import NDArray

logger: Logger = logging.getLogger()

# Every Gaia DR4 star down to a magnitude limit, whole sky, brightest first, plus
# the stars of Gaia's bright-star table. Built once from the ESA Gaia archive by
# scripts/build_catalog.py and committed: DR4 is a fixed release, so nothing is
# fetched at runtime.
CATALOG_PATH: Path = Path(__file__).resolve().parent.parent / "data" / "gaia_dr4.csv.gz"

# Degrees of sky around the centre, when a request doesn't say
DEFAULT_RADIUS: float = 50

# Stars per chunk of a streamed response
CHUNK_STARS: int = 4000

# A parallax (milliarcseconds) gives a distance: parsecs = 1000 / parallax. Below
# this it is too small to trust, and the star is put on a far shell instead: still
# in the right direction and at the right brightness seen from here, just not
# somewhere you could fly to.
MIN_PARALLAX: float = 0.1
FAR_SHELL: float = 10_000  # parsecs
# Colour (Gaia BP-RP) for the stars that have none: about that of the Sun
DEFAULT_COLOUR: float = 0.8
# One star of the whole-sky stream: x, y, z, absolute magnitude, colour
SKY_RECORD: int = 5


@dataclass(frozen=True)
class Catalog:
    """The whole catalog as parallel arrays, in file order (brightest first)"""

    ra: NDArray[np.float64]  # degrees
    dec: NDArray[np.float64]  # degrees
    mag: NDArray[np.float64]  # Gaia G (V for bright-table stars); smaller is brighter
    hip: NDArray[np.int64]  # Hipparcos id, 0 for none
    vec: NDArray[np.float64]  # unit vectors, shape (n, 3)
    extra: dict[int, str]  # row -> JSON for the few stars with a name or the bright flag
    sky: bytes  # every star as a little-endian float32 record; see sky_records
    named: list[Star]  # the stars that have a name


_catalog: Catalog | None = None


def unit_vectors(ra: NDArray[np.float64], dec: NDArray[np.float64]) -> NDArray[np.float64]:
    """Unit vectors for RA/Dec in degrees: x towards RA 0, z towards the north pole"""
    ra_rad, dec_rad = np.radians(ra), np.radians(dec)
    return np.column_stack((np.cos(dec_rad) * np.cos(ra_rad), np.cos(dec_rad) * np.sin(ra_rad), np.sin(dec_rad)))


def sky_records(
    vec: NDArray[np.float64], mag: NDArray[np.float64], parallax: NDArray[np.float64], colour: NDArray[np.float64]
) -> bytes:
    """The catalog as points in space, for a client that draws it in 3D.

    Each star becomes five float32s: its position in parsecs from the Sun, its
    absolute magnitude (how bright it would be from 10 parsecs) and its colour.
    From the origin that reproduces the sky exactly; from anywhere else the
    client can work out how bright each star looks from there.
    """
    with np.errstate(divide="ignore", invalid="ignore"):
        distance: NDArray[np.float64] = np.where(parallax >= MIN_PARALLAX, 1000 / parallax, FAR_SHELL)
    absolute: NDArray[np.float64] = mag - 5 * np.log10(distance / 10)
    records: NDArray[np.float32] = np.column_stack((
        vec * distance[:, None],
        absolute,
        np.where(np.isnan(colour), DEFAULT_COLOUR, colour),
    )).astype("<f4")
    return records.tobytes()


def load_catalog() -> Catalog:
    """Read the catalog file into memory; called once at startup"""
    global _catalog
    ra: list[float] = []
    dec: list[float] = []
    mag: list[float] = []
    parallax: list[float] = []
    colour: list[float] = []
    hip: list[int] = []
    extra: dict[int, str] = {}
    named: list[Star] = []
    with gzip.open(CATALOG_PATH, "rt", newline="", encoding="utf-8") as file:
        for index, row in enumerate(csv.DictReader(file)):
            ra.append(float(row["ra"]))
            dec.append(float(row["dec"]))
            mag.append(float(row["mag"]))
            parallax.append(float(row["plx"]) if row["plx"] else math.nan)
            colour.append(float(row["bp_rp"]) if row["bp_rp"] else math.nan)
            hip.append(int(row["hip"]) if row["hip"] else 0)
            if row["name"]:
                extra[index] = f',"name":{json.dumps(row["name"])}' + (',"bright":true' if row["bright"] else "")
                star: Star = {
                    "ra": ra[-1],
                    "dec": dec[-1],
                    "mag": mag[-1],
                    "hip": hip[-1] or None,
                    "name": row["name"],
                    "index": index,
                }
                if row["bright"]:
                    star["bright"] = True
                named.append(star)
    if not ra:
        raise RuntimeError(f"{CATALOG_PATH} has no stars in it")

    ra_array, dec_array, mag_array = np.array(ra), np.array(dec), np.array(mag)
    vec: NDArray[np.float64] = unit_vectors(ra_array, dec_array)
    _catalog = Catalog(
        ra=ra_array,
        dec=dec_array,
        mag=mag_array,
        hip=np.array(hip, dtype=np.int64),
        vec=vec,
        extra=extra,
        sky=sky_records(vec, mag_array, np.array(parallax), np.array(colour)),
        named=named,
    )
    logger.info("Loaded %d stars from %s", len(ra), CATALOG_PATH.name)
    return _catalog


def catalog() -> Catalog:
    return _catalog if _catalog is not None else load_catalog()


def select(center: tuple[float, float], radius: float) -> NDArray[np.intp]:
    """Catalog rows within a disc of the given radius around an RA/Dec, all in degrees.

    Rows come back in catalog order, so brightest first.
    """
    cat: Catalog = catalog()
    towards: NDArray[np.float64] = unit_vectors(np.array([center[0]]), np.array([center[1]])).reshape(3)
    cosines: NDArray[np.float64] = cat.vec @ towards
    return np.flatnonzero(cosines >= math.cos(math.radians(radius)))


def stream_stars(center: tuple[float, float], radius: float) -> Iterator[str]:
    """One SkyResponse JSON document, yielded a chunk of stars at a time.

    Nothing is built up front but the row numbers, so memory stays flat however
    much sky is asked for, and the brightest stars are on the wire first.
    """
    cat: Catalog = catalog()
    rows: NDArray[np.intp] = select(center, radius)
    head: str = json.dumps({"center": {"ra": center[0], "dec": center[1]}, "count": len(rows)})
    # Open the document, leaving it ready for the stars array
    yield head[:-1] + ',"stars":['

    for start in range(0, len(rows), CHUNK_STARS):
        part: NDArray[np.intp] = rows[start : start + CHUNK_STARS]
        ras: list[float] = cast(list[float], cat.ra[part].tolist())
        decs: list[float] = cast(list[float], cat.dec[part].tolist())
        mags: list[float] = cast(list[float], cat.mag[part].tolist())
        hips: list[int] = cast(list[int], cat.hip[part].tolist())
        extras: list[str] = [cat.extra.get(row, "") for row in cast(list[int], part.tolist())]
        body: str = ",".join(
            f'{{"ra":{ra!r},"dec":{dec!r},"mag":{mag!r},"hip":{hip or "null"}{extra}}}'
            for ra, dec, mag, hip, extra in zip(ras, decs, mags, hips, extras, strict=True)
        )
        yield body if start == 0 else "," + body

    yield "]}"


def stream_sky() -> Iterator[bytes]:
    """The whole sky as binary records (see sky_records), brightest first, a chunk at a time"""
    sky: bytes = catalog().sky
    step: int = CHUNK_STARS * SKY_RECORD * 4
    for start in range(0, len(sky), step):
        yield sky[start : start + step]
