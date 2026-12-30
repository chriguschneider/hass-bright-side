"""What a cloudless sky would deliver."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from functools import lru_cache
from math import radians, sin

from .sun import Sun, sun_position

# Extraterrestrial irradiance used by Meinel & Meinel (1976).
_SOLAR_CONSTANT = 1353.0
# A cloudless sky adds about 13 % diffuse light to the beam.
CLEAR_BEAM_SHARE = 0.87


def clear_sky_dni(sun: Sun) -> float:
    """Direct normal irradiance of a cloudless sky (Meinel & Meinel 1976)."""
    if sun.elevation <= 1:
        return 0.0
    air_mass = 1 / sin(radians(sun.elevation))
    return _SOLAR_CONSTANT * 0.7 ** (air_mass**0.678)


def clear_sky_ghi(sun: Sun) -> float:
    """Global horizontal irradiance of a cloudless sky."""
    if sun.elevation <= 1:
        return 0.0
    return clear_sky_dni(sun) * sin(radians(sun.elevation)) / CLEAR_BEAM_SHARE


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
