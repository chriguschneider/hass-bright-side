"""Suggest the efficiency of a surface from its own clear hours.

In an hour that is clear and free of shade from start to end, the clear-sky
model says what a surface should deliver. Measured power over that power at an
efficiency of 100 % is the surface's efficiency; the median over many such
hours is the suggestion.

The efficiency is never fitted together with the light (ADR-0003): the beam
comes from the clear-sky model, and from the measured light only the ratio of
sky to beam, which does not change when every efficiency is scaled alike. It
is a suggestion: nothing in the plant changes by itself.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from statistics import median
from typing import Any

# Clear hours needed before a suggestion is shown, and kept for it: a few
# clear days, and the newest weeks once dirt or snow change a surface. A design
# choice, not measured yet (docs/validation.md).
MIN_HOURS = 20
KEEP_HOURS = 60
# Moments an hour needs to count, as a panel needs in a day (engine/monitor.py).
_MIN_SAMPLES = 3


@dataclass(frozen=True, slots=True)
class Suggestion:
    """The suggested efficiency (0..1), None until there are enough hours."""

    efficiency: float | None
    hours: int


class Calibration:
    """Collects, per surface, the efficiency seen in every clear hour."""

    def __init__(self, surfaces: Sequence[str]) -> None:
        self._surfaces = tuple(surfaces)
        self._hour = ""
        # Surface -> [sum of the ratios, samples] of the hour so far.
        self._open: dict[str, list[float]] = {}
        # Surfaces whose hour was not clear or not free of shade at some moment.
        self._spoiled: set[str] = set()
        self._hours: dict[str, list[float]] = {s: [] for s in self._surfaces}

    def observe(self, hour: str, ratios: Mapping[str, float]) -> None:
        """Add one moment; a surface without a ratio spoils its hour.

        ``hour`` names the local clock hour, ``ratios`` hold measured over
        clear-sky power at 100 % for the surfaces that qualify right now.
        """
        if hour != self._hour:
            self._close_hour()
            self._hour, self._open, self._spoiled = hour, {}, set()
        for surface in self._surfaces:
            if (ratio := ratios.get(surface)) is None:
                self._spoiled.add(surface)
                continue
            total = self._open.setdefault(surface, [0.0, 0])
            total[0] += ratio
            total[1] += 1

    def _close_hour(self) -> None:
        for surface, (total, count) in self._open.items():
            if surface in self._spoiled or count < _MIN_SAMPLES:
                continue
            self._hours[surface] = [*self._hours[surface], total / count][-KEEP_HOURS:]

    def suggestions(self) -> dict[str, Suggestion]:
        """Per surface the suggested efficiency and the clear hours behind it."""
        return {
            surface: Suggestion(
                median(hours) if len(hours) >= MIN_HOURS else None, len(hours)
            )
            for surface, hours in self._hours.items()
        }

    def as_dict(self) -> dict[str, Any]:
        """Return a JSON-ready copy."""
        return {
            "hour": self._hour,
            "open": {s: list(t) for s, t in self._open.items()},
            "spoiled": sorted(self._spoiled),
            "hours": {s: [round(v, 4) for v in h] for s, h in self._hours.items()},
        }

    def forget(self, surface: str) -> None:
        """Start over for a surface that was moved or tilted."""
        self._open.pop(surface, None)
        self._spoiled.discard(surface)
        if surface in self._hours:
            self._hours[surface] = []

    def scale(self, surface: str, factor: float) -> None:
        """Multiply what a surface collected, for a changed rated power.

        Not for a changed efficiency: the ratios are taken at 100 % and do not
        depend on it, so an accepted suggestion keeps suggesting itself.
        """
        if surface in self._open:
            self._open[surface][0] *= factor
        if surface in self._hours:
            self._hours[surface] = [v * factor for v in self._hours[surface]]

    def restore(self, data: Mapping[str, Any]) -> None:
        """Take over what ``as_dict`` wrote; surfaces no longer known are dropped.

        Raises on anything else and then changes nothing.
        """
        known = set(self._surfaces)
        hour = str(data.get("hour", ""))
        open_ = {
            s: [float(t[0]), int(t[1])]
            for s, t in data.get("open", {}).items()
            if s in known
        }
        spoiled = {s for s in data.get("spoiled", ()) if s in known}
        hours = {
            surface: [float(v) for v in values][-KEEP_HOURS:]
            for surface, values in data.get("hours", {}).items()
            if surface in known
        }
        self._hour, self._open, self._spoiled = hour, open_, spoiled
        self._hours.update(hours)
