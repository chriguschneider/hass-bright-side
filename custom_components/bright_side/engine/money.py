"""What a time cost, earned and saved, and when the plant is paid off (ADR-0015).

Prices are per kWh in the currency of Home Assistant. They may be negative.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, timedelta
from math import ceil

from .balance import Flow

# A year is only known from a year: summer brings several times what winter does.
# A few days may be missing. What a kWh from the sun brings needs a month. Choices,
# not measured (docs/validation.md).
YEAR = 365
YEAR_MAY_LACK = 35
MONTH = 30
# Beyond this nobody can say anything.
_LONGEST = 100 * YEAR


@dataclass(frozen=True, slots=True)
class Money:
    """Money of an hour or a day; None where a price or an energy is missing."""

    # Paid for what came from the grid, got for what went to it.
    cost: float | None = None
    earned: float | None = None
    # What the house would have cost from the grid alone, less ``cost``. Charging
    # the battery from the grid counts against it, using that later for it, so an
    # hour can be negative. ``saved + earned`` is what the plant brought.
    saved: float | None = None


def _worth(wh: float | None, price: float | None) -> float | None:
    if wh is None:
        return None
    if wh == 0:
        # Costs nothing, whatever the price is.
        return 0.0
    return None if price is None else wh / 1000 * price


def money(hour: Flow, buy: float | None, sell: float | None) -> Money:
    """The money of a time in which the prices did not change much."""
    used = None
    if hour.house is not None and hour.imported is not None:
        used = hour.house - hour.imported
    return Money(
        cost=_worth(hour.imported, buy),
        earned=_worth(hour.exported, sell),
        saved=_worth(used, buy),
    )


@dataclass(frozen=True, slots=True)
class PaidOff:
    """How much of its cost the plant has brought."""

    # From the days that are known, and how many they are.
    brought: float
    days: int
    # For the days since the start that are not; None while that cannot be told.
    estimated: float | None
    # Of the cost, 1 is all of it.
    share: float | None
    # About when it will be; None when it is, or while that cannot be told.
    about: date | None


def _per_day(
    brought: Mapping[date, float], sun: Mapping[date, float], today: date
) -> float | None:
    """What the plant brings on a mean day of a year.

    What a Wh of the sun brought on the days whose money is known, for all the
    sun of the last year. With the money of the whole year that is its mean.
    """
    year = [
        sun[day]
        for n in range(1, YEAR + 1)
        if (day := today - timedelta(days=n)) in sun
    ]
    both = [day for day in brought if day in sun]
    if len(year) < YEAR - YEAR_MAY_LACK or len(both) < MONTH:
        return None
    # The days of the last year first; older ones had other prices.
    last = [day for day in both if day >= today - timedelta(days=YEAR)]
    both = last if len(last) >= MONTH else both
    delivered = sum(sun[day] for day in both)
    if delivered <= 0:
        return None
    return sum(brought[day] for day in both) / delivered * sum(year) / len(year)


def paid_off(
    cost: float,
    since: date | None,
    today: date,
    brought: Mapping[date, float],
    sun: Mapping[date, float],
) -> PaidOff:
    """How far the plant is. ``brought`` is money by day, ``sun`` Wh by day.

    Without ``since`` nobody knows how many days are missing. Then only a plant
    that is paid off by what is known has a ``share``.
    """
    brought = {
        day: value
        for day, value in brought.items()
        if day < today and (since is None or day >= since)
    }
    known = sum(brought.values())
    per_day = _per_day(brought, sun, today)
    unknown = 0 if since is None else max((today - since).days - len(brought), 0)
    estimated: float | None = 0.0
    if unknown:
        estimated = None if per_day is None else per_day * unknown
    share = about = None
    if estimated is not None and (since is not None or known >= cost):
        share = (known + estimated) / cost
        if per_day is not None and per_day > 0:
            days = ceil((cost - known - estimated) / per_day)
            if 0 < days <= _LONGEST:
                about = today + timedelta(days=days)
    return PaidOff(
        brought=known, days=len(brought), estimated=estimated, share=share, about=about
    )
