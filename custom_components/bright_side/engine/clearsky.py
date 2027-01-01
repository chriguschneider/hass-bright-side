"""What a cloudless sky would deliver.

The curves follow the classic form ``a * exp(-b / sin(elevation))``. Their
constants are measured at public weather stations, one year of ten-minute
values, only full sunshine (docs/validation.md). Do not replace them with the
Meinel formula: it reads 20 to 35 % too low while the sun stands below 12°.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from functools import lru_cache
from math import exp, radians, sin, sqrt

from .sun import Sun, sun_position

# A usual clear sky below 1100 m: the upper quartile of the sunny values.
_CLEAR_BEAM = (1070.0, 0.11)
_CLEAR_SKY = 95.0
# The clearest air: their 99th percentile, mountains up to 2300 m included.
_MAX_BEAM = (1190.0, 0.07)


def _beam(sun: Sun, strength: float, extinction: float) -> float:
    if sun.elevation <= 1:
        return 0.0
    return strength * exp(-extinction / sin(radians(sun.elevation)))


def clear_sky_dni(sun: Sun) -> float:
    """Direct normal irradiance of a cloudless sky."""
    return _beam(sun, *_CLEAR_BEAM)


def max_dni(sun: Sun) -> float:
    """Direct normal irradiance in the clearest air, a fitted upper bound."""
    return _beam(sun, *_MAX_BEAM)


def clear_sky_ghi(sun: Sun) -> float:
    """Global horizontal irradiance of a cloudless sky."""
    if sun.elevation <= 1:
        return 0.0
    sin_el = sin(radians(sun.elevation))
    return clear_sky_dni(sun) * sin_el + _CLEAR_SKY * sqrt(sin_el)


@lru_cache(maxsize=1024)
def clear_sky_day(day: date, latitude: float, longitude: float) -> float:
    """Global horizontal energy of a cloudless day in Wh/m², solar midnight on."""
    half_hour = timedelta(minutes=30)
    start = datetime(day.year, day.month, day.day, tzinfo=UTC) - timedelta(
        hours=longitude / 15
    )
    return sum(
        clear_sky_ghi(sun_position(start + half_hour * (n + 0.5), latitude, longitude))
        / 2
        for n in range(48)
    )
