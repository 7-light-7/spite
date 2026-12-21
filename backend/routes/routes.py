import logging
from logging import Logger

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from models.dtos.center_params import DecParam, RaParam
from models.dtos.place_response import PlaceResponse
from models.dtos.radius_param import RadiusParam
from models.dtos.satellites_response import SatellitesResponse
from models.dtos.sky_response import SkyResponse
from models.dtos.star import Star
from services.places_service import place_under
from services.satellites_service import satellites_over
from services.stars_service import DEFAULT_RADIUS, SKY_RECORD, catalog, stream_sky, stream_stars

logger: Logger = logging.getLogger()
router: APIRouter = APIRouter()


@router.get("/healthz")
def get_health()-> dict[str, str]:
    """Simple Health Check"""
    return {
        "status": "ok"
    }


@router.get("/sky", response_class=StreamingResponse)
def get_sky() -> StreamingResponse:
    """Every star as a point in space: 20-byte records of five little-endian float32s
    (x, y, z in parsecs from the Sun, absolute magnitude, colour), brightest first"""
    size: int = len(catalog().sky)
    return StreamingResponse(
        stream_sky(),
        media_type="application/octet-stream",
        headers={
            "Content-Length": str(size),
            "X-Star-Count": str(size // (SKY_RECORD * 4)),
            # Gaia DR4 is a fixed release; the bytes only change when the catalog file is rebuilt
            "Cache-Control": "public, max-age=86400",
        },
    )


@router.get("/sky/named")
def get_named_stars() -> list[Star]:
    """The few hundred stars that have a name, for labels"""
    return catalog().named


# FastAPI can't infer a streamed body's shape, so the route names the model for /docs
@router.get("/stars", response_class=StreamingResponse, responses={200: {"model": SkyResponse}})
def get_stars(ra: RaParam = 0, dec: DecParam = 0, radius: RadiusParam = DEFAULT_RADIUS) -> StreamingResponse:
    """Stars around a point, as JSON"""
    return StreamingResponse(stream_stars((ra, dec), radius), media_type="application/json")


@router.get("/satellites")
def get_satellites(ra: RaParam = 0, dec: DecParam = 0, radius: RadiusParam = DEFAULT_RADIUS) -> SatellitesResponse:
    """Satellites crossing this patch of sky, seen from the place on Earth beneath it"""
    response: SatellitesResponse | None = satellites_over((ra, dec), radius)
    if response is None:
        raise HTTPException(status_code=503, detail="No satellite data yet; the orbit source could not be reached")
    return response


@router.get("/place")
def get_place(ra: RaParam = 0, dec: DecParam = 0) -> PlaceResponse:
    """The name of the place on Earth this point of sky is straight above right now"""
    return place_under((ra, dec))
