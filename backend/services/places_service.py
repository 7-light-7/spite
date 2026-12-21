import json
import logging
import os
import threading
import time
import urllib.error
import urllib.request
from http.client import HTTPResponse
from logging import Logger
from pathlib import Path
from typing import Literal, cast

from models.dtos.place_response import PlaceResponse

logger: Logger = logging.getLogger()

# Two free, keyless services between them name anywhere on Earth: Nominatim
# (OpenStreetMap) knows the land, Marine Regions knows the seas and oceans.
NOMINATIM: str = "https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=en&lat={lat}&lon={lon}"
MARINE_REGIONS: str = "https://www.marineregions.org/rest/getGazetteerRecordsByLatLong.json/{lat}/{lon}/"
# Nominatim's usage policy wants a User-Agent that identifies the application, and
# at most one request a second. Set GEOCODER_USER_AGENT to the site's own name.
USER_AGENT: str = os.environ.get("GEOCODER_USER_AGENT", "sky-viewer/1.0")
NOMINATIM_INTERVAL: float = 1.1  # seconds between requests

# The spot under a view slides west a quarter of a degree a minute, so lookups are
# snapped to a grid that size: one per view per minute at most. Every answer is
# kept on disk for good, so the longer this runs, the less it asks anyone.
GRID: float = 0.25  # degrees, of latitude and of longitude
CACHE_PATH: Path = Path(__file__).resolve().parent.parent / "cache" / "places.json"
RETRY_AFTER: float = 5 * 60  # seconds before asking again about a spot that failed
# Anyone can ask about any spot, so what is remembered has a ceiling; past it the oldest go.
# 50,000 names is a few MB on disk and far more than visitors looking around will reach.
MAX_PLACES: int = 50_000
MAX_FAILED: int = 5_000

# Marine Regions returns every region containing the point, of dozens of kinds.
# These are the kinds with names a person would use, best first.
SEA_KINDS: tuple[str, ...] = ("IHO Sea Area", "Sea", "Ocean", "General Sea Area")

Kind = Literal["land", "sea"]
_places: dict[str, tuple[str, Kind]] = {}
_failed: dict[str, float] = {}  # grid point -> when the lookup last failed
_loaded: bool = False
_last_nominatim: float = 0
_lock: threading.Lock = threading.Lock()


def fetch(url: str) -> object:
    request: urllib.request.Request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with cast(HTTPResponse, urllib.request.urlopen(request, timeout=20)) as response:
        return cast(object, json.loads(response.read()))


def land_name(lat: float, lon: float) -> str | None:
    """Town or county, region and country from Nominatim; None over water"""
    global _last_nominatim
    wait: float = _last_nominatim + NOMINATIM_INTERVAL - time.time()
    if wait > 0:
        time.sleep(wait)
    _last_nominatim = time.time()
    result = cast(dict[str, object], fetch(NOMINATIM.format(lat=lat, lon=lon)))
    address = cast(dict[str, str], result.get("address") or {})
    local: str | None = next(
        (address[key] for key in ("city", "town", "village", "municipality", "county") if key in address), None
    )
    parts: list[str] = []
    for part in (local, address.get("state") or address.get("region"), address.get("country")):
        if part and part not in parts:
            parts.append(part)
    return ", ".join(parts) or None


def sea_name(lat: float, lon: float) -> str | None:
    """The most specific sea or ocean from Marine Regions; None if it has none"""
    try:
        records = cast(list[dict[str, object]], fetch(MARINE_REGIONS.format(lat=lat, lon=lon)))
    except urllib.error.HTTPError as error:
        if error.code == 404:  # its way of saying nothing is here
            return None
        raise
    for kind in SEA_KINDS:
        for record in records:
            if record.get("placeType") == kind and record.get("preferredGazetteerName"):
                return str(record["preferredGazetteerName"]).strip()
    return None


def subpoint(center: tuple[float, float], now: float) -> tuple[float, float]:
    """Where on Earth an RA/Dec is straight overhead: latitude, longitude (-180..180)"""
    ra, dec = center
    # Greenwich mean sidereal time, degrees: how far the sky has turned past Greenwich
    sidereal: float = 280.46061837 + 360.98564736629 * (now - 946728000) / 86400
    return dec, (ra - sidereal + 180) % 360 - 180


def place_under(center: tuple[float, float]) -> PlaceResponse:
    """The name of the place beneath an RA/Dec right now.

    A spot not looked up before is looked up here, unless another lookup is
    already running: then this answers "unnamed" at once and the caller's next
    poll finds it. The geocoders allow a request a second, and a queue of
    callers each waiting their turn would tie up the server.
    """
    global _loaded
    lat, lon = subpoint(center, time.time())
    lat, lon = round(lat / GRID) * GRID, round(lon / GRID) * GRID
    key: str = f"{lat:g},{lon:g}"
    if _loaded and key in _places:
        return {"name": _places[key][0], "kind": _places[key][1], "lat": lat, "lon": lon}
    if not _lock.acquire(blocking=False):
        return {"name": None, "kind": None, "lat": lat, "lon": lon}
    try:
        if not _loaded:
            _loaded = True
            try:
                _places.update(cast(dict[str, tuple[str, Kind]], json.loads(CACHE_PATH.read_text())))
            except FileNotFoundError:
                pass
            except (OSError, ValueError):
                logger.warning("Unreadable place cache %s; starting again", CACHE_PATH)

        if key not in _places and time.time() - _failed.get(key, 0) >= RETRY_AFTER:
            try:
                name: str | None = land_name(lat, lon)
                kind: Kind = "land"
                if name is None:
                    name, kind = sea_name(lat, lon), "sea"
                if name is None:
                    raise ValueError("neither geocoder has a name for it")
                _places[key] = (name, kind)
                while len(_places) > MAX_PLACES:
                    del _places[next(iter(_places))]  # dicts keep insertion order: this is the oldest
                CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
                # Write beside then rename, so a crash mid-write never leaves a half file
                tmp: Path = CACHE_PATH.with_suffix(".tmp")
                _ = tmp.write_text(json.dumps(_places, ensure_ascii=False, separators=(",", ":")))
                _ = tmp.replace(CACHE_PATH)
            except (OSError, ValueError) as error:
                if len(_failed) >= MAX_FAILED:
                    _failed.clear()
                _failed[key] = time.time()
                logger.warning("Could not name the place at %s (%s)", key, error)

        found: tuple[str, Kind] | None = _places.get(key)
    finally:
        _lock.release()
    return {"name": found[0] if found else None, "kind": found[1] if found else None, "lat": lat, "lon": lon}
