"""What the next hours do to the battery, and what is left over (ADR-0015).

The simplest way a battery can work, and the way most do: what the sun delivers
goes to the house first, then into the battery, then to the grid. What is missing
comes from the battery down to its reserve, then from the grid. It says what
happens when nobody interferes. Losses are not in it.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta

_HOUR = timedelta(hours=1)


@dataclass(frozen=True, slots=True)
class Battery:
    """A battery as it is now: energies in Wh, greatest powers in W."""

    capacity: float
    charge: float
    reserve: float
    charging: float
    discharging: float


@dataclass(frozen=True, slots=True)
class Coming:
    """A time to come, and what sun and house are expected to bring and use in Wh."""

    start: datetime
    end: datetime
    sun: float | None
    house: float | None


@dataclass(frozen=True, slots=True)
class Expected:
    """What that does: the charge at its end, and what the grid takes and gives."""

    start: datetime
    charge: float | None
    imported: float
    exported: float


@dataclass(frozen=True, slots=True)
class Outlook:
    """The times to come, as far as sun and house are known without a gap."""

    hours: tuple[Expected, ...]
    # The first time it is full or down to its reserve, the start if it is that
    # already. None when that does not happen in these hours.
    full_at: datetime | None
    empty_at: datetime | None


def outlook(battery: Battery | None, coming: Iterable[Coming]) -> Outlook:
    """Go through the hours; None is a house without a battery."""
    charge = battery.charge if battery else 0.0
    full_at = empty_at = None
    hours: list[Expected] = []
    for step in coming:
        if step.sun is None or step.house is None:
            break
        length = (step.end - step.start) / _HOUR
        over = step.sun - step.house
        moved = 0.0
        if battery is not None and length > 0:
            if full_at is None and charge >= battery.capacity:
                full_at = step.start
            if empty_at is None and charge <= battery.reserve:
                empty_at = step.start
            if over > 0:
                room = max(battery.capacity - charge, 0.0)
                power = min(over / length, battery.charging)
                moved = min(power * length, room)
                if full_at is None and room <= power * length:
                    full_at = step.start + room / power * _HOUR
            elif over < 0:
                room = max(charge - battery.reserve, 0.0)
                power = min(-over / length, battery.discharging)
                moved = -min(power * length, room)
                if empty_at is None and room <= power * length:
                    empty_at = step.start + room / power * _HOUR
            charge += moved
        rest = over - moved
        hours.append(
            Expected(
                start=step.start,
                charge=charge if battery else None,
                imported=max(-rest, 0.0),
                exported=max(rest, 0.0),
            )
        )
    return Outlook(tuple(hours), full_at, empty_at)
