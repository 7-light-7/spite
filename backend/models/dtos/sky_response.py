from typing import TypedDict

from models.dtos.star import Star


class SkyResponse(TypedDict):
    center: dict[str, float]
    count: int  # how many stars follow, known before they are streamed
    stars: list[Star]
