"""Expected power of every panel under a forecast sky.

A weather source delivers global and diffuse radiation on a horizontal plane
per interval (ADR-0005). Every panel is calculated on its own, with its learned
shading or the horizon of its surface, the same way as the expected power of a
measurement; surfaces and the plant are sums of panels (ADR-0004).
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from .geometry import beam_on_plane
from .light import light_from_horizontal
from .plant import DEFAULT_AMBIENT, Plant
from .sun import sun_position

# How finely a gap in the forecast is checked for daylight.
_DARK_CHECK = timedelta(minutes=15)


@dataclass(frozen=True, slots=True)
class Step:
    """Mean power in W over [start, end)."""

    start: datetime
    end: datetime
    panels: dict[str, float]
    surfaces: dict[str, float]
    # Mean direct sun on every facade in W/m², the beam only (ADR-0003).
    facades: dict[str, float] = field(default_factory=dict)

    @property
    def total(self) -> float:
        """Power of the whole plant."""
        return sum(self.surfaces.values())

    @property
    def energy(self) -> float:
        """Energy of the whole plant over the interval, in Wh."""
        return self.total * (self.end - self.start).total_seconds() / 3600


def forecast(
    plant: Plant,
    intervals: Iterable[tuple[datetime, datetime, float, float]],
    latitude: float,
    longitude: float,
    ambient: float = DEFAULT_AMBIENT,
) -> list[Step]:
    """Expected power per interval of (start, end, global, diffuse) in W/m².

    The radiation is a mean over the interval, so the sun is taken in its
    middle; at the edge it would stand where it was a whole half step away.
    Learns nothing: the shading maps only change from measurements.
    """
    steps = []
    for start, end, ghi, dhi in intervals:
        sun = sun_position(start + (end - start) / 2, latitude, longitude)
        if sun.elevation <= 0:
            panels = {p: 0.0 for s in plant.surfaces for p in s.units}
            facades = {f.id: 0.0 for f in plant.facades}
        else:
            light = light_from_horizontal(sun, ghi, dhi)
            panels = plant.expected_powers(sun, light, ambient)
            facades = {
                f.id: beam_on_plane(light.dni, sun, f.azimuth, f.tilt)
                for f in plant.facades
            }
        surfaces = {s.id: sum(panels[p] for p in s.units) for s in plant.surfaces}
        steps.append(Step(start, end, panels, surfaces, facades))
    return steps


@dataclass(frozen=True, slots=True)
class Energy:
    """Energy in Wh over a period, per panel and per surface."""

    panels: dict[str, float]
    surfaces: dict[str, float]

    @property
    def total(self) -> float:
        """Energy of the whole plant."""
        return sum(self.surfaces.values())


def energy(
    steps: Sequence[Step],
    start: datetime,
    end: datetime,
    latitude: float,
    longitude: float,
) -> Energy | None:
    """Energy between ``start`` and ``end``; None where the forecast has a gap.

    A step that only partly overlaps counts with that part of its mean power.
    A gap is never filled with 0 (ADR-0006), unless the sun is below the
    horizon all through it: then 0 is not an estimate but a fact.
    """
    panels: dict[str, float] = {}
    surfaces: dict[str, float] = {}
    covered = start
    for step in sorted(steps, key=lambda s: s.start):
        low, high = max(step.start, start), min(step.end, end)
        if high <= low:
            continue
        if low > covered and not _dark(covered, low, latitude, longitude):
            return None
        hours = (high - low).total_seconds() / 3600
        for key, power in step.panels.items():
            panels[key] = panels.get(key, 0.0) + power * hours
        for key, power in step.surfaces.items():
            surfaces[key] = surfaces.get(key, 0.0) + power * hours
        covered = max(covered, high)
    if not surfaces or (covered < end and not _dark(covered, end, latitude, longitude)):
        return None
    return Energy(panels, surfaces)


def hourly(steps: Iterable[Step]) -> dict[datetime, float]:
    """Energy of the whole plant in Wh per hour, keyed by the start of the hour.

    Steps of a quarter hour fall into the hour they start in.
    """
    hours: dict[datetime, float] = {}
    for step in steps:
        hour = step.start.replace(minute=0, second=0, microsecond=0)
        hours[hour] = hours.get(hour, 0.0) + step.energy
    return dict(sorted(hours.items()))


def _dark(start: datetime, end: datetime, latitude: float, longitude: float) -> bool:
    moment = start
    while True:
        if sun_position(moment, latitude, longitude).elevation > 0:
            return False
        if moment >= end:
            return True
        moment = min(moment + _DARK_CHECK, end)
