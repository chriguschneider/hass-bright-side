"""Find a panel that has become weak, and tell it from shade or a weak surface.

A panel is compared with the better panels of its own surface on sunny days,
against what the learned shading says it should deliver (ADR-0004). So new
shade stops counting once it is learned, and a surface that is evenly weaker
(dirt, snow, a cloud bank on one side) is nobody's fault: every panel falls
with it.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from .shading import BIN_AZIMUTH, BIN_ELEVATION
from .sun import Sun

# Consecutive sunny days a panel must be weak before it is reported (issue #19).
REPORT_DAYS = 3
# Weaker than this share of the better panels is "clearly less". The same line
# as for a faulty panel in ADR-0004: below half it is not shade or dirt.
WEAK_SHARE = 0.5
# Light that makes a day "sunny": the direct beam the shading map learns from,
# seen at this many different sun positions (about four hours of sun).
SUNNY_DNI = 300
_SUNNY_POSITIONS = 6
# A panel needs this many samples in a day to be compared.
_MIN_SAMPLES = 3


def _upper_quartile(values: Sequence[float]) -> float:
    ordered = sorted(values)
    position = 0.75 * (len(ordered) - 1)
    index = int(position)
    upper = ordered[min(index + 1, len(ordered) - 1)]
    return ordered[index] + (upper - ordered[index]) * (position - index)


class PanelMonitor:
    """Counts the sunny days on which a panel delivers clearly less than its peers.

    Only surfaces with at least two panels are watched: a lone panel has no one
    to be compared with, and its weakness is the surface's.
    """

    def __init__(self, groups: Mapping[str, Sequence[str]]) -> None:
        self._groups = {
            surface: tuple(panels)
            for surface, panels in groups.items()
            if len(panels) >= 2
        }
        self._day = ""
        self._positions: set[str] = set()
        # Panel -> [sum of performance, samples] of the day so far.
        self._today: dict[str, list[float]] = {}
        self._streak: dict[str, int] = {}
        self._loss: dict[str, float] = {}

    @property
    def watched(self) -> tuple[str, ...]:
        """The surfaces that have enough panels to be compared."""
        return tuple(self._groups)

    def observe(
        self, sun: Sun, day: str, dni: float, performance: Mapping[str, float | None]
    ) -> None:
        """Add one moment; ``day`` is the local date, ``performance`` per panel."""
        if day != self._day:
            if self._day:
                self._close_day()
            self._day, self._positions, self._today = day, set(), {}
        if dni < SUNNY_DNI:
            return
        self._positions.add(
            f"{int(sun.azimuth // BIN_AZIMUTH)}/{int(sun.elevation // BIN_ELEVATION)}"
        )
        for panels in self._groups.values():
            for panel in panels:
                if (value := performance.get(panel)) is not None:
                    total = self._today.setdefault(panel, [0.0, 0])
                    total[0] += value
                    total[1] += 1

    def _close_day(self) -> None:
        if len(self._positions) < _SUNNY_POSITIONS:
            return
        for panels in self._groups.values():
            means = {
                p: self._today[p][0] / self._today[p][1]
                for p in panels
                if p in self._today and self._today[p][1] >= _MIN_SAMPLES
            }
            if len(means) < 2:
                continue
            reference = _upper_quartile(list(means.values()))
            if reference <= 0:
                continue
            for panel, mean in means.items():
                share = mean / reference
                if share < WEAK_SHARE:
                    self._streak[panel] = self._streak.get(panel, 0) + 1
                    self._loss[panel] = 1 - share
                else:
                    self._streak.pop(panel, None)
                    self._loss.pop(panel, None)

    def problems(self) -> dict[str, dict[str, float]]:
        """Per surface the weak panels and the share they lack (0..1)."""
        return {
            surface: {
                p: round(self._loss[p], 3)
                for p in panels
                if self._streak.get(p, 0) >= REPORT_DAYS
            }
            for surface, panels in self._groups.items()
        }

    def as_dict(self) -> dict[str, Any]:
        """Return a JSON-ready copy."""
        return {
            "day": self._day,
            "positions": sorted(self._positions),
            "today": {p: list(t) for p, t in self._today.items()},
            "streak": dict(self._streak),
            "loss": dict(self._loss),
        }

    def restore(self, data: Mapping[str, Any]) -> None:
        """Take over what ``as_dict`` wrote; panels no longer watched are dropped.

        Raises on anything else and then changes nothing.
        """
        known = {p for panels in self._groups.values() for p in panels}
        day = str(data.get("day", ""))
        positions = {str(p) for p in data.get("positions", ())}
        today = {
            p: [float(t[0]), int(t[1])]
            for p, t in data.get("today", {}).items()
            if p in known
        }
        streak = {p: int(n) for p, n in data.get("streak", {}).items() if p in known}
        loss = {p: float(v) for p, v in data.get("loss", {}).items() if p in known}
        self._day, self._positions, self._today = day, positions, today
        self._streak, self._loss = streak, loss
