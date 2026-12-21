import json
import logging
import math
import threading
import time
import urllib.request
from dataclasses import dataclass
from http.client import HTTPResponse
from logging import Logger
from pathlib import Path
from typing import cast

import numpy as np
from models.dtos.satellites_response import Satellite, SatellitesResponse
from numpy.typing import NDArray
from services.stars_service import unit_vectors
from utils.orbit_typed import Orbits

logger: Logger = logging.getLogger()

# CelesTrak publishes orbital elements for everything tracked in orbit, free and
# without a key. A satellite's position is computed from them here (SGP4).
CELESTRAK: str = "https://celestrak.org/NORAD/elements/gp.php?GROUP={group}&FORMAT=json"
# Which of CelesTrak's groups to show. A satellite in several keeps the first, so
# the notable ones come before the Starlink swarm. Together these put about thirty
# satellites in a 50-degree view; everything active would be nearer a hundred and forty.
GROUPS: tuple[str, ...] = ("stations", "visual", "science", "weather", "gps-ops", "starlink")

# Elements are reissued about daily and CelesTrak asks not to be polled more than
# every couple of hours. Past the TTL they are refetched; if that fails the old
# ones are used, since a prediction only drifts slowly as its elements age.
ELEMENTS_TTL: float = 6 * 60 * 60  # seconds
RETRY_AFTER: float = 10 * 60  # seconds to wait after a failed fetch
CACHE_PATH: Path = Path(__file__).resolve().parent.parent / "cache" / "satellites.json"

# Each response covers a stretch of time so the client can animate between polls:
# a little of the past for the trail, and the future until well past the next poll
STEP: float = 2  # seconds between samples
PAST_STEPS: int = 10
FUTURE_STEPS: int = 45
# Degrees beyond the view to look for satellites that might cross into it between rough checks
ROUGH_MARGIN: float = 15

# WGS84 ellipsoid
EARTH_RADIUS: float = 6378.137  # km, equatorial
EARTH_FLATTENING: float = 1 / 298.257223563


@dataclass(frozen=True)
class Elements:
    """One fetch of orbital elements, ready to propagate"""

    fetched_at: float
    ids: list[int]
    names: list[str]
    groups: list[str]
    orbits: Orbits


# Each group is fetched and kept on its own: CelesTrak answers 403 to a repeat
# download of a group whose data has not changed, and one group failing should
# not cost the others. group -> (fetched at, records)
_groups: dict[str, tuple[float, list[dict[str, object]]]] = {}
_elements: Elements | None = None
_loaded: bool = False
_last_attempt: float = 0
_refresh: threading.Lock = threading.Lock()


def download(group: str) -> list[dict[str, object]]:
    """One group's elements from CelesTrak, one record per satellite"""
    with cast(HTTPResponse, urllib.request.urlopen(CELESTRAK.format(group=group), timeout=30)) as response:
        records = cast(list[dict[str, object]], json.loads(response.read()))
    if not records or "NORAD_CAT_ID" not in records[0]:
        raise ValueError(f"CelesTrak returned no satellites for {group}")
    return records


def build() -> Elements | None:
    """Merge the groups into one set to propagate. A satellite in several groups keeps the first."""
    by_id: dict[object, tuple[str, dict[str, object]]] = {}
    for group in GROUPS:
        for record in _groups.get(group, (0.0, []))[1]:
            _ = by_id.setdefault(record["NORAD_CAT_ID"], (group, record))
    if not by_id:
        return None
    return Elements(
        fetched_at=min(fetched_at for fetched_at, _ in _groups.values()),
        ids=[cast(int, record["NORAD_CAT_ID"]) for _, record in by_id.values()],
        names=[str(record["OBJECT_NAME"]) for _, record in by_id.values()],
        groups=[group for group, _ in by_id.values()],
        orbits=Orbits([record for _, record in by_id.values()]),
    )


def elements() -> Elements | None:
    """Current orbital elements: memory, then disk, refetching stale groups. None if there have never been any."""
    global _elements, _loaded, _last_attempt
    with _refresh:
        changed: bool = False
        if not _loaded:
            _loaded = True
            try:
                saved = cast(dict[str, tuple[float, list[dict[str, object]]]], json.loads(CACHE_PATH.read_text()))
                _groups.update({group: (float(at), records) for group, (at, records) in saved.items() if group in GROUPS})
                changed = True
            except FileNotFoundError:
                pass
            except (OSError, ValueError, TypeError):
                logger.warning("Unreadable satellite cache %s; refetching", CACHE_PATH)

        now: float = time.time()
        stale: list[str] = [g for g in GROUPS if g not in _groups or now - _groups[g][0] >= ELEMENTS_TTL]
        if stale and now - _last_attempt >= RETRY_AFTER:
            _last_attempt = now
            fetched: int = 0
            for group in stale:
                try:
                    _groups[group] = (now, download(group))
                    fetched += 1
                except (OSError, ValueError) as error:
                    logger.warning("Could not refresh satellite group %s (%s); keeping what there is", group, error)
            if fetched:
                changed = True
                try:
                    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
                    # Write beside then rename, so a crash mid-write never leaves a half file
                    tmp: Path = CACHE_PATH.with_suffix(".tmp")
                    _ = tmp.write_text(json.dumps(_groups, separators=(",", ":")))
                    _ = tmp.replace(CACHE_PATH)
                except OSError as error:
                    # Still good in memory; only a restart would have to fetch again
                    logger.warning("Could not save the satellite cache %s (%s)", CACHE_PATH, error)
                logger.info("Fetched orbital elements for %d of %d stale satellite groups", fetched, len(stale))
        if changed:
            _elements = build()
        return _elements


def observer(center: tuple[float, float]) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """The place on Earth's surface where the view centre is straight overhead.

    Returns its position (km from Earth's centre) and its zenith direction. In the
    catalog's frame neither changes as the Earth turns: the place itself slides
    west along the ground, which is what the page's footer reports.
    """
    zenith: NDArray[np.float64] = unit_vectors(np.array([center[0]]), np.array([center[1]])).reshape(3)
    latitude: float = math.radians(center[1])  # geodetic: "overhead" is perpendicular to the ellipsoid
    longitude: float = math.radians(center[0])
    eccentricity_sq: float = EARTH_FLATTENING * (2 - EARTH_FLATTENING)
    normal: float = EARTH_RADIUS / math.sqrt(1 - eccentricity_sq * math.sin(latitude) ** 2)
    position: NDArray[np.float64] = np.array([
        normal * math.cos(latitude) * math.cos(longitude),
        normal * math.cos(latitude) * math.sin(longitude),
        normal * (1 - eccentricity_sq) * math.sin(latitude),
    ])
    return position, zenith


def satellites_over(center: tuple[float, float], radius: float) -> SatellitesResponse | None:
    """Satellites passing within `radius` degrees of an RA/Dec, as seen from the place beneath it.

    None if no orbital elements could ever be fetched.
    """
    current: Elements | None = elements()
    if current is None:
        return None

    now: float = time.time()
    times: NDArray[np.float64] = now + STEP * np.arange(-PAST_STEPS, FUTURE_STEPS + 1, dtype=np.float64)
    place, zenith = observer(center)

    def sightlines(positions: NDArray[np.float64]) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
        """Direction and distance from the observer. Unlike a star, a satellite is
        close enough that where it appears depends on where you stand."""
        sight: NDArray[np.float64] = positions - place
        distance: NDArray[np.float64] = np.linalg.norm(sight, axis=2)
        return sight / distance[:, :, None], distance

    # With thousands of satellites, first find the few anywhere near the view at the
    # start, now or the end; only those are worth propagating at every sample
    rough, valid = current.orbits.positions(times[[0, PAST_STEPS, -1]])
    reach: float = math.cos(math.radians(min(radius + ROUGH_MARGIN, 180)))
    near: NDArray[np.bool_] = (sightlines(rough)[0] @ zenith >= reach).any(axis=1) & valid
    candidates: list[int] = np.flatnonzero(near).tolist()
    positions, valid = current.orbits.positions(times, candidates)
    sight, distance = sightlines(positions)
    in_view: NDArray[np.bool_] = (sight @ zenith >= math.cos(math.radians(radius))).any(axis=1) & valid
    ranges = cast(list[float], distance[:, PAST_STEPS].tolist())

    satellites: list[Satellite] = []
    for row in np.flatnonzero(in_view).tolist():
        index: int = candidates[row]
        x, y, z = sight[row, :, 0], sight[row, :, 1], sight[row, :, 2]
        ra: NDArray[np.float64] = np.degrees(np.arctan2(y, x)) % 360
        dec: NDArray[np.float64] = np.degrees(np.arcsin(z))
        satellites.append({
            "id": current.ids[index],
            "name": current.names[index],
            "group": current.groups[index],
            "range": round(ranges[row]),
            "path": cast(list[list[float]], np.round(np.column_stack((ra, dec)), 4).tolist()),
        })
    return {
        "time": now,
        "step": STEP,
        "past": PAST_STEPS,
        "elements_age": round(now - current.fetched_at),
        "satellites": satellites,
    }
