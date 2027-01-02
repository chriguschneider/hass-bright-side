"""What was forecast and what was measured, day by day (ADR-0014).

One short string per local day, so three years of a large plant stay below
500 KB (tests/test_engine_history.py)::

    first hour:Wh,Wh,...;Wh of every panel,...;Wh of removed panels;r

The hours are those of the forecast of the evening before, without the dark ones
at the start of the day. The panels follow the order of ``units``; an empty
place is a panel without a value. ``r`` marks a forecast that was recalculated
later. Parts at the end that are empty are left out.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta, tzinfo
from math import ceil
from typing import Any

from .forecast import CURVE_STEP, Step, power_curve

# The running calendar year and the two before (ADR-0014).
KEEP = 1096
_HOUR = timedelta(hours=1)
# The day on which the clocks go back.
_MOST_HOURS = 25
_RECALCULATED = "r"


def evening_hours(
    steps: Sequence[Step],
    start: datetime,
    end: datetime,
    latitude: float,
    longitude: float,
) -> list[float] | None:
    """Energy of the plant in Wh for every hour since ``start``, a local midnight.

    A day has 23, 24 or 25 of them. None where the forecast has a gap, by the
    same rule as ``energy``.
    """
    # Two local times of one zone subtract on the wall clock, which would make
    # the day of a clock change 24 hours long.
    start, end = start.astimezone(UTC), end.astimezone(UTC)
    curve = power_curve(steps, start, end, latitude, longitude)
    if len(curve) < ceil((end - start) / CURVE_STEP) or not any(curve.values()):
        return None
    hours = [0.0] * ceil((end - start) / _HOUR)
    for moment, power in curve.items():
        length = min(CURVE_STEP, end - moment) / _HOUR
        hours[(moment - start) // _HOUR] += sum(power.values()) * length
    return hours


def measured_days(
    rows: Mapping[str, Iterable[Mapping[str, Any]]],
    units: Mapping[str, str],
    zone: tzinfo,
) -> dict[str, dict[str, int]]:
    """Energy of every panel in Wh by local day, from hourly means in W.

    ``rows`` are the hours of every sensor, with ``start`` in epoch seconds, and
    ``units`` names the sensor of every panel. A panel without a value on a day
    is missing there, never 0.

    An hour counts for the day in which it begins. The hours are those of UTC,
    so where the clocks differ from it by half an hour, one begins at 23:30 and
    its second half lies after midnight. It is not split: as a rule both halves
    are dark, and the sum over the days stays right.
    """
    days: dict[str, dict[str, float]] = {}
    for unit, sensor in units.items():
        for row in rows.get(sensor, ()):
            if (mean := row["mean"]) is None:
                continue
            day = datetime.fromtimestamp(row["start"], zone).date().isoformat()
            panels = days.setdefault(day, {})
            panels[unit] = panels.get(unit, 0.0) + mean
    return {
        day: {unit: round(wh) for unit, wh in panels.items()}
        for day, panels in days.items()
    }


@dataclass(frozen=True, slots=True)
class Day:
    """One local day, all energies in whole Wh."""

    # By the hour since local midnight; None without a forecast.
    forecast: tuple[int, ...] | None = None
    # Measured, by panel; a panel without a value is missing, never 0.
    panels: dict[str, int] = field(default_factory=dict)
    # Measured by panels that have been removed since.
    other: int | None = None
    # The forecast was calculated later, not made the evening before.
    recalculated: bool = False

    @property
    def measured(self) -> int | None:
        """Energy of the whole plant, None while nothing is known."""
        if not self.panels and self.other is None:
            return None
        return sum(self.panels.values()) + (self.other or 0)


class History:
    """The days of a plant by local date.

    They stay the strings they are stored as and are read when somebody asks:
    writing the file is then no work, however many panels there are.
    """

    def __init__(self) -> None:
        self._units: list[str] = []
        self._rows: dict[str, str] = {}

    def __len__(self) -> int:
        return len(self._rows)

    @property
    def first(self) -> str | None:
        """The first day there is."""
        return min(self._rows, default=None)

    def day(self, day: str) -> Day:
        """What is known about a day; an empty one if nothing is."""
        row = self._rows.get(day)
        return Day() if row is None else self._decode(row)

    def predict(self, day: str, hours: Sequence[float], today: str) -> bool:
        """Keep the latest forecast for a day that has not begun.

        Returns whether that changed anything.
        """
        if day <= today:
            return False
        forecast = tuple(round(wh) for wh in hours)
        kept = replace(self.day(day), forecast=forecast, recalculated=False)
        return self.put(day, kept, today)

    def recalculate(self, day: str, hours: Sequence[float], today: str) -> bool:
        """Add a forecast that was calculated later to a day that has none.

        Returns whether that changed anything.
        """
        if (known := self.day(day)).forecast is not None:
            return False
        forecast = tuple(round(wh) for wh in hours)
        return self.put(
            day, replace(known, forecast=forecast, recalculated=True), today
        )

    def measure(self, day: str, panels: Mapping[str, int], today: str) -> bool:
        """Add what the panels delivered to a day that does not know it yet.

        Returns whether that changed anything.
        """
        if not panels or (known := self.day(day)).measured is not None:
            return False
        return self.put(day, replace(known, panels=dict(panels)), today)

    def retire(self, units: Collection[str]) -> bool:
        """Move the energy of every panel that is not in ``units`` to ``other``.

        The sum of the plant stays as it was. Returns whether there was one.
        """
        if set(self._units) <= set(units):
            return False
        days = {day: self._decode(row) for day, row in self._rows.items()}
        self._units = [u for u in self._units if u in units]
        for day, value in days.items():
            gone = [wh for u, wh in value.panels.items() if u not in units]
            if gone:
                value = replace(
                    value,
                    panels={u: wh for u, wh in value.panels.items() if u in units},
                    other=(value.other or 0) + sum(gone),
                )
            # Also a day without one of them: the places of the others moved.
            self._rows[day] = self._encode(value)
        return True

    def put(self, day: str, value: Day, today: str) -> bool:
        """Store a day and let go of those that are too old.

        Returns whether the day is another one than before.
        """
        before = self._rows.get(day)
        self._rows[day] = self._encode(value)
        oldest = date(date.fromisoformat(today).year - 2, 1, 1).isoformat()
        days = sorted(d for d in self._rows if d >= oldest)[-KEEP:]
        self._rows = {d: self._rows[d] for d in days}
        return self._rows.get(day) != before

    def as_dict(self) -> dict[str, Any]:
        """Return a JSON-ready copy."""
        return {"units": list(self._units), "days": dict(self._rows)}

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> tuple[History, int]:
        """Read what ``as_dict`` wrote, and count the damaged days left out.

        Raises when it is something else altogether.
        """
        history = cls()
        units, days = data["units"], data["days"]
        if not isinstance(units, list) or not all(isinstance(u, str) for u in units):
            raise TypeError("units are no list of names")
        history._units = list(units)
        for day, row in days.items():
            try:
                if date.fromisoformat(day).isoformat() != day:
                    continue
                history._decode(row)
            except (AttributeError, ValueError):
                continue
            history._rows[day] = row
        return history, len(days) - len(history)

    def _encode(self, value: Day) -> str:
        hours = ""
        if (forecast := value.forecast) is not None:
            first = next((n for n, wh in enumerate(forecast) if wh), len(forecast))
            hours = f"{first}:{','.join(map(str, forecast[first:]))}"
        self._units += [u for u in value.panels if u not in self._units]
        panels = ",".join(str(value.panels.get(u, "")) for u in self._units)
        other = "" if value.other is None else str(value.other)
        mark = _RECALCULATED if value.recalculated else ""
        return ";".join((hours, panels.rstrip(","), other, mark)).rstrip(";")

    def _decode(self, row: str) -> Day:
        """Read one row; ValueError when it is damaged."""
        parts = row.split(";")
        hours, panels, other, mark = parts + [""] * (4 - len(parts))
        forecast = None
        if hours:
            dark, values = hours.split(":")
            lit = tuple(int(wh) for wh in values.split(",")) if values else ()
            first = int(dark)
            if first < 0 or not 0 < first + len(lit) <= _MOST_HOURS:
                raise ValueError("not the hours of a day")
            forecast = (0,) * first + lit
        energies = panels.split(",") if panels else []
        if len(energies) > len(self._units) or mark not in ("", _RECALCULATED):
            raise ValueError("more than a day has")
        return Day(
            forecast=forecast,
            panels={
                u: int(wh) for u, wh in zip(self._units, energies, strict=False) if wh
            },
            other=int(other) if other else None,
            recalculated=bool(mark),
        )
