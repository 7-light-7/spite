from typing import Annotated

from fastapi import Query

# Where a view points. Every endpoint about "this patch of sky" takes the pair.
RaParam = Annotated[float, Query(ge=0, lt=360, description="Right ascension of the view centre, degrees")]
DecParam = Annotated[float, Query(ge=-90, le=90, description="Declination of the view centre, degrees")]
