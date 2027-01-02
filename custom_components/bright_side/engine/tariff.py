"""The coming prices a price sensor carries in its attributes (ADR-0016).

Integrations hand them out as lists of hours or quarter hours under names of
their own, so it is the shape that is read, not the name: objects with a start
and a price, or pairs of time and price. A list only counts while it agrees with
what the sensor says now, otherwise it is another price or another unit. A list
without times is not guessed at.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, tzinfo
from decimal import Decimal, InvalidOperation
from math import isfinite

_HOUR = timedelta(hours=1)
# Quarter hours, half hours and hours. Anything longer is no price by the hour.
_LENGTHS = (timedelta(minutes=15), timedelta(minutes=30), _HOUR)
_STARTS = (
    "start", "start_time", "startsAt", "starts_at", "startTime", "time", "hour",
    "from", "valid_from",
)  # fmt: skip
_ENDS = ("end", "end_time", "endsAt", "ends_at", "endTime", "till", "to", "valid_to")
# Fields that are a price, the usual names first: they win where two fit.
_NAMES = ("value", "price", "total", "price_per_kwh", "value_inc_vat")
_HINTS = ("price", "value", "total", "cost", "rate", "tariff", "preis", "prix")
# How far a state may be from the list. A state is often rounded, so half of its
# last decimal is allowed, but no more than this share of the price: "0.3" may
# stand for 0.304, not for 0.34.
_SHARE = 0.02

# (start in UTC, length) -> price
type Slots = dict[tuple[datetime, timedelta], float]


@dataclass(frozen=True, slots=True)
class _List:
    """One list, read with one of its price fields."""

    # Lists of the same kind hold the same price: today's and tomorrow's.
    kind: tuple[object, ...]
    slots: Slots


def tolerance(state: str, floor: float) -> float:
    """How far an entry may be from ``state``, never less than ``floor``."""
    value = Decimal(state)
    exponent = value.as_tuple().exponent
    assert isinstance(exponent, int)
    half = 0.5 * 10.0 ** min(exponent, 0)
    return max(floor, min(half, _SHARE * abs(float(value))))


def _time(given: object, zone: tzinfo) -> datetime | None:
    """A time with a date and an hour; one without a zone is of ``zone``."""
    if isinstance(given, str):
        if len(given) <= 10:
            return None
        try:
            given = datetime.fromisoformat(given)
        except ValueError:
            return None
    if not isinstance(given, datetime):
        return None
    return given if given.tzinfo else given.replace(tzinfo=zone)


def _price(given: object) -> float | None:
    if isinstance(given, bool) or not isinstance(given, int | float):
        return None
    return float(given) if isfinite(given) else None


def _times(given: Sequence[object], zone: tzinfo) -> list[datetime] | None:
    """The times in UTC, None unless every one is a time.

    A time without a zone that comes a second time is the hour the clocks go
    back over.
    """
    found: list[datetime] = []
    seen: set[datetime] = set()
    for value in given:
        if (at := _time(value, zone)) is None:
            return None
        utc = at.astimezone(UTC)
        if utc in seen and at.fold == 0:
            utc = at.replace(fold=1).astimezone(UTC)
        seen.add(utc)
        found.append(utc)
    return found


def _lengths(
    starts: Sequence[datetime], ends: Sequence[object], zone: tzinfo
) -> list[timedelta] | None:
    """How long every entry is: to its end, or else the step of the list."""
    ordered = sorted(set(starts))
    gaps = (b - a for a, b in zip(ordered, ordered[1:], strict=False))
    step = min(gaps, default=_HOUR)
    lengths = []
    for start, given in zip(starts, ends, strict=True):
        end = _time(given, zone)
        length = step if end is None else end.astimezone(UTC) - start
        if length not in _LENGTHS:
            return None
        lengths.append(length)
    return lengths


def _slots(
    starts: Sequence[datetime],
    lengths: Sequence[timedelta],
    prices: Iterable[float | None],
) -> Slots | None:
    """None when one time has two prices."""
    slots: Slots = {}
    for start, length, price in zip(starts, lengths, prices, strict=True):
        if price is None:
            continue
        if slots.setdefault((start, length), price) != price:
            return None
    return slots


def _read(given: object, zone: tzinfo) -> list[_List]:
    """An attribute as lists of prices, one for every field that may be it."""
    if not isinstance(given, list | tuple) or not given:
        return []
    if all(isinstance(item, Mapping) for item in given):
        return _objects(given, zone)
    if not all(isinstance(item, list | tuple) and len(item) == 2 for item in given):
        return []
    if (starts := _times([item[0] for item in given], zone)) is None:
        return []
    if (lengths := _lengths(starts, [None] * len(given), zone)) is None:
        return []
    slots = _slots(starts, lengths, (_price(item[1]) for item in given))
    return [_List(("pairs",), slots)] if slots else []


def _objects(given: Sequence[Mapping], zone: tzinfo) -> list[_List]:
    keys = given[0].keys()
    start = next((k for k in _STARTS if k in keys), None)
    if start is None:
        return []
    end = next((k for k in _ENDS if k in keys), None)
    if (starts := _times([item.get(start) for item in given], zone)) is None:
        return []
    ends = [item.get(end) if end else None for item in given]
    if (lengths := _lengths(starts, ends, zone)) is None:
        return []
    fields = [
        k
        for k in dict.fromkeys(k for item in given for k in item)
        if isinstance(k, str)
        and k not in (start, end)
        and any(hint in k.lower() for hint in _HINTS)
    ]
    fields.sort(key=lambda k: _NAMES.index(k) if k in _NAMES else len(_NAMES))
    found = []
    for field in fields:
        slots = _slots(starts, lengths, (_price(item.get(field)) for item in given))
        if slots:
            found.append(_List((start, end, field, frozenset(keys)), slots))
    return found


def _hours(slots: Slots) -> dict[datetime, float]:
    """The mean of every hour of UTC that is covered in full."""
    seen: dict[datetime, dict[timedelta, list[tuple[float, float]]]] = {}
    for (start, length), price in slots.items():
        hour = start.replace(minute=0, second=0, microsecond=0)
        while hour < start + length:
            part = (min(start + length, hour + _HOUR) - max(start, hour)) / _HOUR
            seen.setdefault(hour, {}).setdefault(length, []).append((price, part))
            hour += _HOUR
    found = {}
    for hour, by_length in seen.items():
        # The finest entries that fill the hour.
        for length in sorted(by_length):
            parts = by_length[length]
            if abs(sum(part for _, part in parts) - 1) < 1e-6:
                found[hour] = sum(price * part for price, part in parts)
                break
    return found


def _agrees(slots: Slots, now: datetime, state: float, allowed: float) -> bool:
    """Whether the entry for now, or the mean of this hour, is the state."""
    said = [
        price
        for (start, length), price in slots.items()
        if start <= now < start + length
    ]
    hour = now.replace(minute=0, second=0, microsecond=0)
    if (mean := _hours(slots).get(hour)) is not None:
        said.append(mean)
    return any(abs(price - state) <= allowed for price in said)


def _merge(lists: Sequence[Slots]) -> Slots:
    """All of them together, without the times on which they disagree."""
    merged: Slots = {}
    doubtful = set()
    for slots in lists:
        for at, price in slots.items():
            if merged.setdefault(at, price) != price:
                doubtful.add(at)
    return {at: price for at, price in merged.items() if at not in doubtful}


def known_prices(
    attributes: Mapping[str, object],
    state: str,
    now: datetime,
    zone: tzinfo,
    floor: float = 0.0,
) -> dict[datetime, float]:
    """The prices from the hour that runs on, by the start of the hour in UTC.

    In the unit of the state, empty when no list agrees with it. ``floor`` is
    the least that is forgiven, in that unit.
    """
    try:
        value = float(state)
        if not isfinite(value):
            return {}
        allowed = tolerance(state, floor)
    except (ValueError, InvalidOperation):
        return {}
    now = now.astimezone(UTC)
    lists = [_read(given, zone) for given in attributes.values()]
    proven: list[_List] = []
    others: list[list[_List]] = []
    for readings in lists:
        fits = next(
            (r for r in readings if _agrees(r.slots, now, value, allowed)), None
        )
        if fits:
            proven.append(fits)
        else:
            others.append(readings)
    if not proven:
        return {}
    sure = _merge([found.slots for found in proven])
    kinds = {found.kind for found in proven}
    # A list without now, such as tomorrow's, counts when it is of the same kind
    # and says nothing else about a time that is already known.
    more = [
        r.slots
        for readings in others
        for r in readings
        if r.kind in kinds and all(sure.get(at, p) == p for at, p in r.slots.items())
    ]
    first = now.replace(minute=0, second=0, microsecond=0)
    return {
        hour: price
        for hour, price in _hours(sure | _merge(more)).items()
        if hour >= first
    }
