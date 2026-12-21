import csv
import gzip
import json
import logging
import math
import random
from collections.abc import Iterator
from dataclasses import dataclass
from logging import Logger
from pathlib import Path
from typing import cast

import numpy as np
from numpy.typing import NDArray
from utils import healpy_typed as hp

logger: Logger = logging.getLogger()

# Every Gaia DR4 star down to a magnitude limit, whole sky, brightest first, plus
# the stars of Gaia's bright-star table. Built once from the ESA Gaia archive by
# scripts/build_catalog.py and committed: DR4 is a fixed release, so nothing is
# fetched at runtime. The file also carries parallax and colour, unused so far.
CATALOG_PATH: Path = Path(__file__).resolve().parent.parent / "data" / "gaia_dr4.csv.gz"

# A "location" is one of the 48 order-1 HEALPix tiles; the view points at its centre
TILE_ORDER: int = 1
TILE_COUNT: int = hp.nside2npix(1 << TILE_ORDER)

# Degrees of sky around a tile's centre, when a request doesn't say
DEFAULT_RADIUS: float = 50

# Stars per chunk of a streamed response
CHUNK_STARS: int = 4000


@dataclass(frozen=True)
class Catalog:
    """The whole catalog as parallel arrays, in file order (brightest first)"""

    ra: NDArray[np.float64]  # degrees
    dec: NDArray[np.float64]  # degrees
    mag: NDArray[np.float64]  # Gaia G (V for bright-table stars); smaller is brighter
    hip: NDArray[np.int64]  # Hipparcos id, 0 for none
    extra: dict[int, str]  # row -> JSON for the few stars with a name or the bright flag
    vec: NDArray[np.float64]  # unit vectors, shape (n, 3)


_catalog: Catalog | None = None


def load_catalog() -> Catalog:
    """Read the catalog file into memory; called once at startup"""
    global _catalog
    ra: list[float] = []
    dec: list[float] = []
    mag: list[float] = []
    hip: list[int] = []
    extra: dict[int, str] = {}
    with gzip.open(CATALOG_PATH, "rt", newline="", encoding="utf-8") as file:
        for index, row in enumerate(csv.DictReader(file)):
            ra.append(float(row["ra"]))
            dec.append(float(row["dec"]))
            mag.append(float(row["mag"]))
            hip.append(int(row["hip"]) if row["hip"] else 0)
            if row["name"]:
                extra[index] = f',"name":{json.dumps(row["name"])}' + (',"bright":true' if row["bright"] else "")
    if not ra:
        raise RuntimeError(f"{CATALOG_PATH} has no stars in it")

    _catalog = Catalog(
        ra=np.array(ra),
        dec=np.array(dec),
        mag=np.array(mag),
        hip=np.array(hip, dtype=np.int64),
        extra=extra,
        vec=hp.ang2vec(ra, dec),
    )
    logger.info("Loaded %d stars from %s", len(ra), CATALOG_PATH.name)
    return _catalog


def catalog() -> Catalog:
    return _catalog if _catalog is not None else load_catalog()


def tile_center(pixel: int) -> tuple[float, float]:
    """RA/Dec of an order-1 tile's centre, degrees"""
    return hp.pix2ang(1 << TILE_ORDER, pixel)


def select(pixel: int, radius: float) -> NDArray[np.intp]:
    """Catalog rows within a disc of the given radius (degrees) around a tile's centre.

    Rows come back in catalog order, so brightest first.
    """
    cat: Catalog = catalog()
    center: NDArray[np.float64] = hp.ang2vec(*tile_center(pixel))
    cosines: NDArray[np.float64] = cat.vec @ center
    return np.flatnonzero(cosines >= math.cos(math.radians(radius)))


def stream_stars(pixel: int, radius: float) -> Iterator[str]:
    """One SkyResponse JSON document, yielded a chunk of stars at a time.

    Nothing is built up front but the row numbers, so memory stays flat however
    much sky is asked for, and the brightest stars are on the wire first.
    """
    cat: Catalog = catalog()
    rows: NDArray[np.intp] = select(pixel, radius)
    center: tuple[float, float] = tile_center(pixel)
    head: str = json.dumps({
        "pixel": pixel,
        "tiles": TILE_COUNT,
        "center": {"ra": center[0], "dec": center[1]},
        "count": len(rows),
    })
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


def random_pixel(avoid: int | None) -> int:
    """Any tile but the one to avoid"""
    return random.choice([p for p in range(TILE_COUNT) if p != avoid])
