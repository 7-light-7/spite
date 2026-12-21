from typing import TypedDict


class Satellite(TypedDict):
    id: int  # NORAD catalog number
    name: str
    group: str  # the CelesTrak group it came from: stations, visual, starlink...
    range: int  # km from the observer, now
    path: list[list[float]]  # [ra, dec] in degrees at each sample; see SatellitesResponse


class SatellitesResponse(TypedDict):
    time: float  # Unix seconds of "now", which is sample number `past` of every path
    step: float  # seconds between samples
    past: int  # how many samples come before now
    elements_age: int  # seconds since the orbital elements were fetched
    satellites: list[Satellite]
