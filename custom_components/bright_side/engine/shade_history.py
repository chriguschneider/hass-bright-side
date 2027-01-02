"""Learn the shade of every panel from hourly means of the past (ADR-0004).

The same map as the live measurement fills (``shading.py``), but the sun moves
about 15° in an hour and passes several bins. So an hour is split into steps:
the light is solved with the average over them, and the share of the beam goes
to every bin in which the sun stood long enough.

The rule and its limits are measured (docs/validation.md). Like everything
learned about shade it never feeds back into the light.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from .geometry import cos_incidence
from .light import coefficients
from .plant import (
    LEARN_COS,
    LEARN_DNI,
    LEARN_ELEVATION,
    Readings,
    Surface,
    beam_share,
    read_surfaces,
    solve,
)
from .shading import ShadingMap, bin_key
from .sun import Sun, sun_position

_STEPS = 12
# Of them in one bin, before the hour says something about it. Half an hour
# would leave most bins empty.
_MIN_STEPS = 3
# Share of a cloudless sky's beam. Stricter is cleaner, but lacks days.
_CLEAR_SHARE = 0.5
# Panels that do not match what the inverter gets report old values. Below
# this input in W the two cannot be compared.
_MATCH_MIN_INPUT = 300
_MATCH = (0.75, 1.3)


@dataclass(frozen=True, slots=True)
class PastHour:
    """Means of one hour; None, or missing, where a sensor has none."""

    start: datetime
    # The local date, as the live measurement counts its days.
    day: str
    # ``curtailed`` when the battery was full at any time of the hour.
    readings: Readings
    pv_input: float | None = None


@dataclass(frozen=True, slots=True)
class _View:
    """How a surface sees the sun during one hour, on average."""

    cos_inc: float
    # Weight of the beam past the horizon, and of the part from the ground.
    beam: float
    ground_beam: float
    diffuse: float


def _view(surface: Surface, suns: Sequence[Sun]) -> _View:
    cos_inc = beam = ground_beam = diffuse = 0.0
    for sun in suns:
        cos = cos_incidence(sun, surface.azimuth, surface.tilt)
        ground, diffuse = coefficients(sun, cos, surface.tilt, 0.0)
        cos_inc += cos
        ground_beam += ground
        beam += ground
        if sun.elevation >= surface.horizon.elevation(sun.azimuth):
            beam += cos
    count = len(suns)
    return _View(cos_inc / count, beam / count, ground_beam / count, diffuse)


def _bins(surface: Surface, suns: Sequence[Sun]) -> list[tuple[Sun, int]]:
    """A sun position in every bin that counts, and the steps spent there."""
    steps: dict[str, list[Sun]] = {}
    for sun in suns:
        if (
            sun.elevation >= LEARN_ELEVATION
            and cos_incidence(sun, surface.azimuth, surface.tilt) >= LEARN_COS
        ):
            steps.setdefault(bin_key(sun), []).append(sun)
    return [
        (in_bin[0], len(in_bin))
        for in_bin in steps.values()
        if len(in_bin) >= _MIN_STEPS
    ]


class ShadeHistory:
    """Fills a new shading map for each of ``units``.

    The hours have to come in the order of time, as the maps keep the last days
    they were given.
    """

    def __init__(
        self,
        surfaces: Sequence[Surface],
        units: Collection[str],
        latitude: float,
        longitude: float,
    ) -> None:
        self._surfaces = tuple(surfaces)
        self._place = latitude, longitude
        self._units = frozenset(units)
        # Only of the units that learned something.
        self.maps: dict[str, ShadingMap] = {}

    def learn(self, hours: Iterable[PastHour]) -> int:
        """Learn from those of the hours that can be trusted; how many were."""
        return sum(self._learn(hour) for hour in hours)

    def _learn(self, hour: PastHour) -> bool:
        half_past = sun_position(hour.start + timedelta(minutes=30), *self._place)
        if (
            half_past.elevation < LEARN_ELEVATION
            or hour.readings.curtailed
            or not self._matches(hour)
        ):
            return False
        step = timedelta(hours=1) / _STEPS
        suns = [
            sun_position(hour.start + step * (n + 0.5), *self._place)
            for n in range(_STEPS)
        ]
        views = {s.id: _view(s, suns) for s in self._surfaces}
        measured, units = read_surfaces(self._surfaces, hour.readings)
        light, _, _ = solve(
            self._surfaces,
            half_past,
            measured,
            False,
            lambda s: (views[s.id].beam, views[s.id].diffuse),
        )
        if light is None or light.dni < max(
            LEARN_DNI, _CLEAR_SHARE * light.clear_sky_dni
        ):
            return False
        for surface in self._surfaces:
            view = views[surface.id]
            if view.cos_inc < LEARN_COS:
                continue
            bins = _bins(surface, suns)
            for unit in surface.units:
                # A mean of 0 is a sensor that was silent, not shade.
                if unit not in self._units or not (own := units.get(unit)):
                    continue
                share = beam_share(
                    own, view.cos_inc, view.ground_beam, view.diffuse, light
                )
                if share is None:
                    continue
                for sun, weight in bins:
                    self.maps.setdefault(unit, ShadingMap()).learn(
                        sun, hour.day, share, weight
                    )
        return True

    def _matches(self, hour: PastHour) -> bool:
        """Whether the panels add up to what the inverter got.

        True where that cannot be told: without the sensor, with little light,
        and while a panel has no value, because then the sum is not known.
        """
        if hour.pv_input is None or hour.pv_input <= _MATCH_MIN_INPUT:
            return True
        total = 0.0
        for surface in self._surfaces:
            power = hour.readings.surfaces.get(surface.id)
            panels = [hour.readings.panels.get(p) for p in surface.panels]
            known = [p for p in panels if p is not None]
            if known and len(known) == len(panels):
                power = sum(known)
            if power is None:
                return True
            total += power
        low, high = _MATCH
        return low <= total / hour.pv_input <= high
