"""What shade takes from the direct sun of a cloudless year.

The year is walked through like the map of the shade on the page does
(``frontend/page-sky.js``): every 7th day, every 10 minutes. A moment weighs
what a clear sky would bring onto the surface then, so a shadow at noon in
summer counts for more than one on a winter morning. Only the direct sun is
counted, neither the light of the sky nor clouds.

All panels of a surface see the same moments, so their weights are summed once
per bin of the shading map and every panel only has to go through the bins.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from .clearsky import clear_sky_dni
from .geometry import cos_incidence
from .horizon import Horizon
from .plant import Surface
from .shading import bin_key
from .sun import Sun, sun_position

_DAY_STEP = 7
_TIME_STEP = timedelta(minutes=10)


@dataclass(frozen=True, slots=True)
class ShadeYear:
    """Shares (0..1) of the direct sun a surface would get without any shade."""

    # What does not arrive at the panel.
    blocked: float
    # The part for which the panel has learned a value, instead of assuming.
    learned: float


def _sky(latitude: float, longitude: float, year: int) -> list[Sun]:
    """Where the sun stands above the horizon, at the moments of the walk."""
    start = datetime(year, 1, 1, tzinfo=UTC)
    return [
        sun
        for day in range(0, 365, _DAY_STEP)
        for step in range(timedelta(days=1) // _TIME_STEP)
        if (
            sun := sun_position(
                start + timedelta(days=day) + step * _TIME_STEP, latitude, longitude
            )
        ).elevation
        > 0
    ]


def _weights(
    sky: Sequence[Sun], azimuth: float, tilt: float, horizon: Horizon
) -> dict[str, tuple[float, float]]:
    """Per bin: all the weight, and the part of it below the surface's horizon."""
    weights: dict[str, tuple[float, float]] = {}
    for sun in sky:
        weight = clear_sky_dni(sun) * cos_incidence(sun, azimuth, tilt)
        if weight <= 0:
            continue
        key = bin_key(sun)
        total, hidden = weights.get(key, (0.0, 0.0))
        if sun.elevation < horizon.elevation(sun.azimuth):
            hidden += weight
        weights[key] = (total + weight, hidden)
    return weights


def _of_panel(
    weights: Mapping[str, tuple[float, float]], known: Mapping[str, float]
) -> ShadeYear | None:
    everything = blocked = learned = 0.0
    for key, (total, hidden) in weights.items():
        everything += total
        if (share := known.get(key)) is None:
            blocked += hidden
        else:
            blocked += share * total
            learned += total
    if not everything:
        return None
    return ShadeYear(blocked / everything, learned / everything)


def shade_years(
    surfaces: Sequence[Surface],
    maps: Mapping[str, Mapping[str, float]],
    latitude: float,
    longitude: float,
    year: int,
) -> dict[str, ShadeYear | None]:
    """The year of every unit; None where the surface never sees the sun.

    ``maps`` holds what ``ShadingMap.blocked`` says for each unit. Where it
    has nothing, the horizon of the surface decides.
    """
    sky = _sky(latitude, longitude, year)
    years: dict[str, ShadeYear | None] = {}
    for surface in surfaces:
        weights = _weights(sky, surface.azimuth, surface.tilt, surface.horizon)
        for unit in surface.units:
            years[unit] = _of_panel(weights, maps.get(unit, {}))
    return years
