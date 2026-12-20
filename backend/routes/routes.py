import logging
from logging import Logger
from typing import Annotated

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse
from models.dtos.radius_param import RadiusParam
from models.dtos.sky_response import SkyResponse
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
