from typing import NotRequired, TypedDict


class Star(TypedDict):
    ra: float
    dec: float
    mag: float  # Gaia G, or V for bright-table stars
    hip: int | None
    name: NotRequired[str]  # IAU name, for the few hundred stars that have one
    index: NotRequired[int]  # in GET /sky/named: which record of GET /sky this star is
    bright: NotRequired[bool]  # from Gaia's bright-star table, not the main catalogue
