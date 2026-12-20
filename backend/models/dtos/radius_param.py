from typing import Annotated

from fastapi import Query

RadiusParam = Annotated[
    float,
    Query(gt=0, le=90, description="How many degrees of sky around the tile's centre to return"),
]