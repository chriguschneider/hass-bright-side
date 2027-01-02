"""What ``bright_side/energy`` suggests for the battery (ADR-0016).

Only in the mode *suggest*. It reads prices and gives the hours to
``engine/suggest.py``; it calls no action and switches nothing. Where something
is missing there is no suggestion, and the answer says what.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta, tzinfo
from statistics import median

from .engine.reserve import Battery, Coming
from .engine.suggest import Priced, suggest
from .flows import Setting

_HOUR = timedelta(hours=1)
# The price of an hour to come is the median of the same hour of these days.
PRICE_DAYS = 7
PRICE_DAYS_NEEDED = 3
# Fewer days say too little about what is usual.
USUAL_DAYS_NEEDED = 3

# Local hour of the day -> price.
type Daily = Mapping[int, float]


def daily_prices(
    mean: Callable[[datetime, datetime], float | None],
    start: datetime,
    end: datetime,
    zone: tzinfo,
) -> dict[int, float]:
    """The median price of every hour of the day, from the days of a time."""
    seen: dict[int, dict[date, list[float]]] = {}
    at = start
    while at < end:
        if (value := mean(at, at + _HOUR)) is not None:
            local = at.astimezone(zone)
            # The hour that comes twice when the clocks go back is one day's.
            seen.setdefault(local.hour, {}).setdefault(local.date(), []).append(value)
        at += _HOUR
    return {
        hour: median(sum(v) / len(v) for v in days.values())
        for hour, days in seen.items()
        if len(days) >= PRICE_DAYS_NEEDED
    }


@dataclass(frozen=True, slots=True)
class Wanted:
    """What a suggestion needs beyond the hours to come, taken on the loop."""

    buy: Setting
    sell: Setting
    # The prices right now, and of sensors those of the days before.
    buy_now: float | None
    sell_now: float | None
    buy_daily: Daily
    sell_daily: Daily
    # The charge has not reported for a while.
    late: bool


def _price(
    setting: Setting, now: float | None, daily: Daily, hour: int, running: bool
) -> float | None:
    if setting.entity is None:
        return setting.fixed
    if running and now is not None:
        return now
    return daily.get(hour)


def _without(missing: str) -> dict:
    return {"state": "unknown", "missing": missing, "gain": None, "stretches": []}


def advice(
    wanted: Wanted,
    battery: Battery | None,
    coming: Sequence[Coming] | None,
    usual_days: Sequence[int],
    now: datetime,
    zone: tzinfo,
) -> dict:
    """The part ``suggestion`` of the answer.

    ``coming`` are the hours until the end of tomorrow, None while the
    consumption is not set up, and ``usual_days`` how many days the usual
    consumption of today and tomorrow rests on.
    """
    if coming is None:
        return _without("house")
    if battery is None:
        return _without("battery")
    if wanted.late:
        return _without("late")
    if any(s.kind is None for s in (wanted.buy, wanted.sell)):
        return _without("prices")
    if not coming or any(hour.sun is None for hour in coming):
        return _without("forecast")
    if min(usual_days) < USUAL_DAYS_NEEDED or any(h.house is None for h in coming):
        return _without("usual")
    hours = []
    for hour in coming:
        clock = hour.start.astimezone(zone).hour
        running = hour.start <= now
        buy = _price(wanted.buy, wanted.buy_now, wanted.buy_daily, clock, running)
        sell = _price(wanted.sell, wanted.sell_now, wanted.sell_daily, clock, running)
        if buy is None or sell is None:
            return _without("price_history")
        hours.append(Priced(hour, buy, sell))
    found = suggest(battery, hours)
    if found is None:
        return {"state": "leave", "missing": None, "gain": None, "stretches": []}
    return {
        "state": "suggest",
        "missing": None,
        "gain": round(found.gain, 2),
        "stretches": [
            {
                "action": s.action,
                "start": s.start.isoformat(),
                "end": s.end.isoformat(),
                "energy": round(s.energy),
            }
            for s in found.stretches
        ],
    }
