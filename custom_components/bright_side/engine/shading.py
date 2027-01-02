"""Learned shading: which part of the beam reaches a panel, per sun position.

A chimney or a tree shades single panels, at the same sun position every day.
So the map is learned from the panel's own output: the sky is divided into
bins, and every bin remembers which share of the beam arrived there on recent
sunny days. Nothing has to be measured or drawn by hand.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from statistics import median
from typing import Any

from .sun import Sun

BIN_AZIMUTH = 10
BIN_ELEVATION = 6
# Days kept per bin. The sun passes a bin only a few weeks twice a year, and a
# median over 9 days ignores up to 4 days with a passing cloud or a dirty panel.
KEEP_DAYS = 9
# One day alone may have been a cloud; two agree.
MIN_DAYS = 2
# The gain applies to every sun position, also to those nobody knows yet. The
# first known ones may all be shaded (winter mornings) and would pass for a weak
# panel, so it stays 1 until the map has seen more (docs/validation.md).
_MIN_BINS_FOR_GAIN = 30
# Where in the sorted bins "unshaded" starts. Higher picks up noise and expects
# too much, lower mistakes a much shaded panel for a weak one (docs/validation.md).
_GAIN_QUANTILE = 0.65
_GAIN_RANGE = (0.7, 1.15)


@dataclass(slots=True)
class _Bin:
    day: str = ""
    total: float = 0.0
    count: int = 0
    history: list[float] = field(default_factory=list)
    # The owner called this shade normal; the past does not overrule that.
    accepted: bool = False

    def add(self, day: str, value: float, weight: int = 1) -> None:
        if day != self.day:
            if self.count:
                self.history = [*self.history, self.total / self.count][-KEEP_DAYS:]
            self.day, self.total, self.count = day, 0.0, 0
        self.total += value * weight
        self.count += weight

    def days(self) -> list[float]:
        """The value of every day it knows, the running one at the end."""
        running = [self.total / self.count] if self.count else []
        return [*self.history, *running]

    def value(self) -> float | None:
        days = self.days()
        return median(days[-KEEP_DAYS:]) if len(days) >= MIN_DAYS else None


def bin_key(sun: Sun) -> str:
    """The bin of the sky a sun position falls into, as ``blocked`` names it."""
    return f"{int(sun.azimuth // BIN_AZIMUTH)}/{int(sun.elevation // BIN_ELEVATION)}"


class ShadingMap:
    """The learned beam share of one panel over the sky."""

    def __init__(self) -> None:
        self._bins: dict[str, _Bin] = {}
        # The gain of the bins as they are; None after every change. A forecast
        # asks for it at every step, and it takes a median of every bin.
        self._gain: float | None = None
        # Counts the changes, so that a map is only written when there are any.
        self.revision = 0

    def _changed(self) -> None:
        self._gain = None
        self.revision += 1

    def learn(self, sun: Sun, day: str, beam_share: float, weight: int = 1) -> None:
        """Add one observation; ``day`` is the local date."""
        self._bins.setdefault(bin_key(sun), _Bin()).add(
            day, min(max(beam_share, 0.0), 1.5), weight
        )
        self._changed()

    def add_past(self, past: ShadingMap) -> None:
        """Put the days of ``past`` before the ones known here.

        They only fill the places that are free: what is known here is newer
        and stays, the running day included. A bin the owner has accepted takes
        nothing at all.
        """
        for key, earlier in past._bins.items():
            known = self._bins.setdefault(key, _Bin())
            if known.accepted:
                continue
            known.history = [*earlier.days(), *known.history][-KEEP_DAYS:]
        self._changed()

    @property
    def gain(self) -> float:
        """How the panel performs unshaded, relative to its surface.

        The unshaded bins are the high ones, so a high quantile over all bins
        separates "this panel is 3 % weaker" from "this panel has a tree".
        """
        if self._gain is None:
            self._gain = self._calculated_gain()
        return self._gain

    def _calculated_gain(self) -> float:
        values = sorted(v for b in self._bins.values() if (v := b.value()) is not None)
        if len(values) < _MIN_BINS_FOR_GAIN:
            return 1.0
        low, high = _GAIN_RANGE
        return min(max(values[int(_GAIN_QUANTILE * (len(values) - 1))], low), high)

    def transmission(self, sun: Sun) -> float | None:
        """Share of the beam that arrives (0..1), None where nothing is known."""
        known = self._bins.get(bin_key(sun))
        value = known.value() if known else None
        return None if value is None else min(value / self.gain, 1.0)

    def accept(self, sun: Sun, day: str) -> bool:
        """Take today's value of this sun position as known, from now on.

        For shade the owner knows about, so that it does not have to come back
        a second day before it counts. It is stored as the days that are
        needed, in place of the ones before; the days that follow outvote it
        like any other. The past (``add_past``) does not: the bin keeps a mark.
        False when nothing was measured here today.
        """
        known = self._bins.get(bin_key(sun))
        if known is None or known.day != day or not known.count:
            return False
        known.history = [known.total / known.count] * MIN_DAYS
        known.accepted = True
        self._changed()
        return True

    def blocked(self) -> dict[str, float]:
        """Share of the beam that is blocked (0..1), by every known bin.

        The key is the number of the azimuth bin and of the elevation bin,
        joined with a slash.
        """
        gain = self.gain
        return {
            key: 1 - min(value / gain, 1.0)
            for key, b in self._bins.items()
            if (value := b.value()) is not None
        }

    @property
    def known_bins(self) -> int:
        """Number of sun positions the map has an answer for."""
        return sum(b.value() is not None for b in self._bins.values())

    def as_dict(self) -> dict[str, Any]:
        """Return a JSON-ready copy."""
        return {
            key: {
                "day": b.day,
                "total": round(b.total, 4),
                "count": b.count,
                "history": [round(v, 3) for v in b.history],
                # Only where set. Earlier versions pass over it.
                **({"accepted": True} if b.accepted else {}),
            }
            for key, b in self._bins.items()
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ShadingMap:
        """Restore a map written by ``as_dict``; raises on anything else."""
        result = cls()
        for key, b in data.items():
            result._bins[str(key)] = _Bin(
                str(b["day"]),
                float(b["total"]),
                int(b["count"]),
                [float(v) for v in b["history"]],
                bool(b.get("accepted", False)),
            )
        return result
