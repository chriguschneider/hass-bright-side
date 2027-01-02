"""Where the power of the house comes from: sun, battery or grid (ADR-0015).

Everything is a mean power in W over the same time, or an energy in Wh, and never
negative. ``None`` is not known, which is not the same as 0.

Import and export in one hour are both real: a cloud passes, a kettle boils. So
an hour is put together from its parts (``Slots``), and what the battery took
from the grid or sold to it is found in those parts.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, fields
from typing import Any

# A part of the hour -> what came into the house and what left it, in W. For the
# grid that is imported and exported, for the battery discharged and charged.
type Slots = Mapping[float, tuple[float, float]]


@dataclass(frozen=True, slots=True)
class Flow:
    """What flowed, and what the house got from where."""

    sun: float | None = None
    house: float | None = None
    imported: float | None = None
    exported: float | None = None
    charged: float | None = None
    discharged: float | None = None
    # The parts of ``house``. What they do not explain is left over: sensors that
    # do not agree, or one that is missing.
    from_sun: float | None = None
    from_battery: float | None = None
    from_grid: float | None = None

    def scaled(self, factor: float) -> Flow:
        """The energy of this power over ``factor`` hours."""
        values = {f.name: getattr(self, f.name) for f in fields(self)}
        return Flow(**{k: v if v is None else v * factor for k, v in values.items()})


def _mean(values: Iterable[float]) -> float | None:
    known = list(values)
    return sum(known) / len(known) if known else None


def _limited(value: float, most: float) -> float:
    return min(max(value, 0.0), most)


def flow(
    sun: float | None,
    house: float | None,
    grid: Slots | None,
    battery: Slots | None,
    measured: bool,
) -> Flow:
    """Put together what flowed.

    ``grid`` and ``battery`` are None where there is none as far as we know, and
    empty while it has nothing to say. Without a sensor for the house
    (``measured``) its consumption is what the others leave.
    """
    imported = _mean(i for i, _ in (grid or {}).values())
    exported = _mean(o for _, o in (grid or {}).values())
    discharged = _mean(i for i, _ in (battery or {}).values())
    charged = _mean(o for _, o in (battery or {}).values())
    both = (
        [(*grid[at], *battery[at]) for at in grid if at in battery]
        if (grid and battery)
        else []
    )
    # Straight from the grid into the battery, and back out again: neither
    # touches the sun or the house.
    stored = _mean(min(gi, bo) for gi, _, _, bo in both) or 0.0
    sold = _mean(min(go, bi) for _, go, bi, _ in both) or 0.0

    known = battery is None or charged is not None
    if not measured:
        house = None
        if sun is not None and imported is not None and exported is not None and known:
            house = sun + imported + (discharged or 0.0) - exported - (charged or 0.0)
            house = max(house, 0.0)
    elif house is not None:
        house = max(house, 0.0)

    direct = by_battery = by_grid = None
    # A grid or battery that is silent could have been anything.
    silent = not known or (grid is not None and imported is None)
    if house is not None and sun is not None and not silent:
        elsewhere = max((exported or 0.0) - sold, 0.0) + max(
            (charged or 0.0) - stored, 0.0
        )
        direct = _limited(sun - elsewhere, min(sun, house))
        if discharged is not None:
            by_battery = max(discharged - sold, 0.0)
        if imported is not None:
            by_grid = _limited(imported - stored, house)
        # Never more than all of it. A meter knows best what was bought; panels
        # report every few minutes and before the losses of the inverter.
        left = house - (by_grid or 0.0)
        own = direct + (by_battery or 0.0)
        if own > left:
            share = left / own
            direct *= share
            by_battery = None if by_battery is None else by_battery * share
    return Flow(
        sun=sun,
        house=house,
        imported=imported,
        exported=exported,
        charged=charged,
        discharged=discharged,
        from_sun=direct,
        from_battery=by_battery,
        from_grid=by_grid,
    )


# Hours of a day that may be unknown. An outage of an hour or two must not cost
# the day, and half a day must not look like a whole one. A choice, not measured.
MAY_LACK = 2


def total(values: Iterable[float | None]) -> float | None:
    """The sum over the hours of a day, None when too many of them are unknown."""
    given = list(values)
    known = [v for v in given if v is not None]
    if not known or len(given) - len(known) > MAY_LACK:
        return None
    return sum(known)


def total_flow(hours: Iterable[Flow]) -> Flow:
    """The sum of every part over the hours of a day."""
    given = list(hours)
    sums: dict[str, Any] = {
        f.name: total(getattr(hour, f.name) for hour in given) for f in fields(Flow)
    }
    return Flow(**sums)
