"""House, grid, battery and money of every day (ADR-0015).

Kept beside the days of ADR-0014 and not in them: an earlier version leaves out
what it does not know there, but takes a longer row for a damaged day. One short
string per local day, whole Wh and hundredths of the currency in the order of
``DayEnergy``. An empty place is not known. More places than this version knows
are left alone.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from dataclasses import dataclass, fields
from datetime import date

from .history import KEEP


@dataclass(frozen=True, slots=True)
class DayEnergy:
    """One local day. The order is the format: new fields only at the end."""

    house: int | None = None
    imported: int | None = None
    exported: int | None = None
    charged: int | None = None
    discharged: int | None = None
    from_sun: int | None = None
    from_battery: int | None = None
    from_grid: int | None = None
    # Hundredths of the currency.
    cost: int | None = None
    earned: int | None = None
    saved: int | None = None
    # 1 where hourly means hid what a sensor for both ways did within the hour:
    # bought, sold, charged and discharged are too small then.
    rough: int | None = None

    @property
    def brought(self) -> int | None:
        """What the plant brought, in hundredths of the currency."""
        if self.saved is None or self.earned is None:
            return None
        return self.saved + self.earned


_FIELDS = tuple(f.name for f in fields(DayEnergy))


def _decode(row: str) -> DayEnergy:
    """Read one row; ValueError when it is damaged."""
    values = [int(part) if part else None for part in row.split(",")]
    return DayEnergy(**dict(zip(_FIELDS, values, strict=False)))


class EnergyDays:
    """The days by local date, as the strings they are stored as."""

    def __init__(self, rows: Mapping[str, str] | None = None) -> None:
        self._rows = dict(rows or {})

    def __len__(self) -> int:
        return len(self._rows)

    def __contains__(self, day: str) -> bool:
        return day in self._rows

    def __iter__(self) -> Iterator[str]:
        return iter(sorted(self._rows))

    def day(self, day: str) -> DayEnergy:
        """What is known about a day; an empty one if nothing is."""
        row = self._rows.get(day)
        return DayEnergy() if row is None else _decode(row)

    def put(self, day: str, value: DayEnergy, today: str) -> bool:
        """Store a day and let go of those that are too old (ADR-0014).

        Returns whether the day is another one than before. A day of which nothing
        is known is not stored.
        """
        parts = (getattr(value, name) for name in _FIELDS)
        row = ",".join("" if v is None else str(v) for v in parts).rstrip(",")
        before = self._rows.get(day)
        if not row or row == before:
            return False
        self._rows[day] = row
        oldest = date(date.fromisoformat(today).year - 2, 1, 1).isoformat()
        kept = sorted(d for d in self._rows if d >= oldest)[-KEEP:]
        self._rows = {d: self._rows[d] for d in kept}
        return day in self._rows

    def copy(self) -> EnergyDays:
        """The same days, for another thread."""
        return EnergyDays(self._rows)

    def as_dict(self) -> dict[str, str]:
        """Return a JSON-ready copy."""
        return dict(self._rows)

    @classmethod
    def from_dict(cls, data: object) -> tuple[EnergyDays, int]:
        """Read what ``as_dict`` wrote, and count the damaged days left out."""
        if not isinstance(data, Mapping):
            return cls(), 0 if data is None else 1
        rows: dict[str, str] = {}
        for day, row in data.items():
            try:
                if date.fromisoformat(day).isoformat() != day:
                    continue
                _decode(row)
            except (AttributeError, TypeError, ValueError):
                continue
            rows[day] = row
        return cls(rows), len(data) - len(rows)
