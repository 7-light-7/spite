"""Typed wrappers around sgp4 and skyfield, which ship no type info.

Each call is suppressed once here, so Unknown types don't spread into callers.
"""

from datetime import UTC, datetime
from typing import cast

import numpy as np
from numpy.typing import NDArray
from sgp4 import omm
from sgp4.api import Satrec, SatrecArray
from skyfield.api import load
from skyfield.sgp4lib import TEME

_timescale = load.timescale()  # pyright: ignore[reportUnknownMemberType]  # built in; no download


class Orbits:
    """A set of satellites that can all be propagated in one call"""

    def __init__(self, elements: list[dict[str, object]]) -> None:
        """elements: OMM records, as CelesTrak's JSON gives them"""
        records: list[Satrec] = []
        for fields in elements:
            record: Satrec = Satrec()
            omm.initialize(record, fields)  # pyright: ignore[reportUnknownMemberType]
            records.append(record)
        self._records: list[Satrec] = records
        self._all: SatrecArray = SatrecArray(records)

    def positions(
        self, times: NDArray[np.float64], only: list[int] | None = None
    ) -> tuple[NDArray[np.float64], NDArray[np.bool_]]:
        """Where the satellites are at each Unix time: all of them, or `only` these rows.

        Returns positions in km from Earth's centre in the same frame as the star
        catalog (GCRS), shape (satellites, times, 3), and which satellites
        propagated without error.
        """
        array: SatrecArray = self._all if only is None else SatrecArray([self._records[i] for i in only])
        julian: NDArray[np.float64] = 2440587.5 + times / 86400
        whole: NDArray[np.float64] = np.floor(julian)
        errors, teme, _ = cast(
            tuple[NDArray[np.uint8], NDArray[np.float64], NDArray[np.float64]],
            array.sgp4(whole, julian - whole),  # pyright: ignore[reportUnknownMemberType]
        )
        # SGP4 works in its own frame (TEME), about 0.4 degrees off the catalog's by now.
        # That rotation barely changes over a minute, so one matrix does for all the times
        middle: datetime = datetime.fromtimestamp(cast(list[float], times.tolist())[len(times) // 2], UTC)
        rotation = cast(
            NDArray[np.float64],
            np.asarray(TEME.rotation_at(_timescale.from_datetime(middle))),  # pyright: ignore[reportUnknownMemberType, reportAny]
        )
        return teme @ rotation, cast(NDArray[np.bool_], errors == 0).all(axis=1)
