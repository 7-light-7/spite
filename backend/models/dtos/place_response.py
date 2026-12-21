from typing import Literal, TypedDict


class PlaceResponse(TypedDict):
    name: str | None  # None when neither geocoder could name the spot
    kind: Literal["land", "sea"] | None
    lat: float  # the spot that was looked up, degrees
    lon: float
