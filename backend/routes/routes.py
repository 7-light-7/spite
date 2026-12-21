import logging
from logging import Logger
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from models.dtos.place_response import PlaceResponse
from models.dtos.radius_param import RadiusParam
from models.dtos.satellites_response import SatellitesResponse
from models.dtos.sky_response import SkyResponse
from services.places_service import place_under
from services.satellites_service import satellites_over
from services.stars_service import DEFAULT_RADIUS, TILE_COUNT, random_pixel, stream_stars

logger: Logger = logging.getLogger()
router: APIRouter = APIRouter()


def sky(pixel: int, radius: float) -> StreamingResponse:
    """A streamed SkyResponse; FastAPI can't infer a streamed body's shape, so each route names the model for /docs"""
    return StreamingResponse(stream_stars(pixel, radius), media_type="application/json")


@router.get("/healthz")
def get_health()-> dict[str, str]:
    """Simple Health Check"""
    return {
        "status": "ok"
    }


@router.get("/stars", response_class=StreamingResponse, responses={200: {"model": SkyResponse}})
def get_stars(pixel: Annotated[int, Query(ge=0, lt=TILE_COUNT, description="Which of the 48 order-1 tiles to look at")] = 0,
    radius: RadiusParam = DEFAULT_RADIUS) -> StreamingResponse:
    """Main Star Call"""
    return sky(pixel, radius)


@router.get("/stars/random", response_class=StreamingResponse, responses={200: {"model": SkyResponse}})
def get_random_stars(avoid: Annotated[int | None, Query(ge=0, lt=TILE_COUNT, description="A tile not to pick, e.g. the current one")] = None,
    radius: RadiusParam = DEFAULT_RADIUS) -> StreamingResponse:
    """Jump to Random location """
    return sky(random_pixel(avoid), radius)


@router.get("/satellites")
def get_satellites(pixel: Annotated[int, Query(ge=0, lt=TILE_COUNT, description="Which of the 48 order-1 tiles to look at")] = 0,
    radius: RadiusParam = DEFAULT_RADIUS) -> SatellitesResponse:
    """Satellites crossing this patch of sky, seen from the place on Earth beneath it"""
    response: SatellitesResponse | None = satellites_over(pixel, radius)
    if response is None:
        raise HTTPException(status_code=503, detail="No satellite data yet; the orbit source could not be reached")
    return response


@router.get("/place")
def get_place(pixel: Annotated[int, Query(ge=0, lt=TILE_COUNT, description="Which of the 48 order-1 tiles to look at")] = 0) -> PlaceResponse:
    """The name of the place on Earth this patch of sky is straight above right now"""
    return place_under(pixel)
