"""Expected power of every panel under a forecast sky.

A weather source delivers global and diffuse radiation on a horizontal plane
per interval (ADR-0005). Every panel is calculated on its own, with its learned
shading or the horizon of its surface, the same way as the expected power of a
measurement; surfaces and the plant are sums of panels (ADR-0004).
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime

from .light import light_from_horizontal
from .plant import DEFAULT_AMBIENT, Plant
from .sun import sun_position


@dataclass(frozen=True, slots=True)
class Step:
    """Mean power in W over [start, end)."""

    start: datetime
    end: datetime
    panels: dict[str, float]
    surfaces: dict[str, float]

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
        else:
            light = light_from_horizontal(sun, ghi, dhi)
            panels = plant.expected_powers(sun, light, ambient)
        surfaces = {s.id: sum(panels[p] for p in s.units) for s in plant.surfaces}
        steps.append(Step(start, end, panels, surfaces))
    return steps
