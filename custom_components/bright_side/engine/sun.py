"""Position of the sun."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from math import asin, atan2, cos, degrees, radians, sin, tan

_J2000 = datetime(2000, 1, 1, 12, tzinfo=UTC)


@dataclass(frozen=True, slots=True)
class Sun:
    """Azimuth and elevation in degrees, without atmospheric refraction."""

    azimuth: float
    elevation: float


def sun_position(when: datetime, latitude: float, longitude: float) -> Sun:
    """Return where the sun stands at an aware datetime.

    Low-precision formula of the Astronomical Almanac (about 0.01° between
    1950 and 2050). Far better than needed: panels and horizons are known to
    a degree at best.
    """
    days = (when - _J2000).total_seconds() / 86400
    mean_longitude = radians((280.460 + 0.9856474 * days) % 360)
    anomaly = radians((357.528 + 0.9856003 * days) % 360)
    ecliptic = mean_longitude + radians(1.915 * sin(anomaly) + 0.020 * sin(2 * anomaly))
    obliquity = radians(23.439 - 0.0000004 * days)
    ascension = atan2(cos(obliquity) * sin(ecliptic), cos(ecliptic))
    declination = asin(sin(obliquity) * sin(ecliptic))
    sidereal_hours = (18.697374558 + 24.06570982441908 * days) % 24
    hour_angle = radians(sidereal_hours * 15 + longitude) - ascension
    lat = radians(latitude)
    elevation = asin(
        sin(lat) * sin(declination) + cos(lat) * cos(declination) * cos(hour_angle)
    )
    azimuth = atan2(
        -sin(hour_angle), tan(declination) * cos(lat) - sin(lat) * cos(hour_angle)
    )
    return Sun(degrees(azimuth) % 360, degrees(elevation))
