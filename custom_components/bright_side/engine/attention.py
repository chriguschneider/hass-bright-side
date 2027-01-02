"""Which panels need somebody, decided over several days (ADR-0004).

A single moment says little: a cloud, a chimney or a dark day makes a healthy
panel weak. Listed is a panel that delivered nothing for days while its
neighbours did, and one the monitor found weak for days without shade as the
reason. Somebody who knows about it can set it aside for a week.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Literal

from .monitor import REPORT_DAYS

# Wh of the best panel of a surface from which a day says something about the
# others. The same limit as COMPARABLE in frontend/page-periods.js.
COMPARABLE = 50
# Local days a panel stays out of the list when somebody sets it aside.
LATER = timedelta(days=7)


@dataclass(frozen=True, slots=True)
class Need:
    """A panel that needs somebody, and why."""

    surface: str
    panel: str
    kind: Literal["nothing", "weak"]
    # Days without any energy; only for "nothing".
    days: int | None = None
    # The share of its output that is missing (0..1); only for "weak".
    loss: float | None = None


@dataclass(frozen=True, slots=True)
class Attention:
    """The panels that need somebody, and how many could be judged at all."""

    needs: tuple[Need, ...]
    # Panels with a verdict; one that is set aside for a reason has none.
    compared: int
    # Panels that have a neighbour to be compared with.
    total: int


def set_aside(since: str | None, today: str) -> bool:
    """Whether a panel that was set aside on the day ``since`` still is.

    A day in the future does not count: the clock was wrong, and the panel
    would be forgotten for longer than anybody asked for.
    """
    if since is None:
        return False
    age = date.fromisoformat(today) - date.fromisoformat(since)
    return timedelta() <= age < LATER


def attention(
    days: Iterable[tuple[str, Mapping[str, int]]],
    problems: Mapping[str, Mapping[str, float]],
    groups: Mapping[str, Sequence[str]],
    today: str,
    snoozed: Mapping[str, str],
) -> Attention:
    """Judge every panel that has a neighbour on its surface.

    ``days`` are the local days with the energy of every panel in Wh, the newest
    first; they are read only as far back as needed. ``problems`` is what the
    monitor reports, ``groups`` the panels of every surface, and ``snoozed`` the
    day on which a panel was set aside.

    A day counts for a surface when its best panel delivered enough. On a darker
    one, or when the whole surface is silent, nobody is at fault; such a day
    neither counts nor interrupts. A panel without a value on a day that counts
    cannot be judged: missing is not 0.
    """
    watched = {s: panels for s, panels in groups.items() if len(panels) >= 2}
    counted = dict.fromkeys(watched, 0)
    # Values among the last days that count, and days without energy in a row.
    values = {p: 0 for panels in watched.values() for p in panels}
    silent = dict.fromkeys(values, 0)
    still_silent = set(values)
    for day, energies in days:
        if day >= today:
            continue
        for surface, panels in watched.items():
            if max(energies.get(p, 0) for p in panels) < COMPARABLE:
                continue
            counted[surface] += 1
            for panel in panels:
                wh = energies.get(panel)
                if wh is not None and counted[surface] <= REPORT_DAYS:
                    values[panel] += 1
                # Below 0 is what the electronics of a dead panel draw.
                if wh is None or wh > 0:
                    still_silent.discard(panel)
                elif panel in still_silent:
                    silent[panel] += 1
        if not still_silent and min(counted.values(), default=0) >= REPORT_DAYS:
            break

    nothing: list[Need] = []
    weak: list[Need] = []
    compared = {p for p, n in values.items() if n >= REPORT_DAYS}
    for surface, panels in watched.items():
        losses = problems.get(surface, {})
        for panel in panels:
            if silent[panel] < REPORT_DAYS and panel not in losses:
                continue
            if set_aside(snoozed.get(panel), today):
                compared.discard(panel)
                continue
            compared.add(panel)
            if silent[panel] >= REPORT_DAYS:
                nothing.append(Need(surface, panel, "nothing", days=silent[panel]))
            else:
                weak.append(Need(surface, panel, "weak", loss=losses[panel]))
    return Attention((*nothing, *weak), len(compared), len(values))
