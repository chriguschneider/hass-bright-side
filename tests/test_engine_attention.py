"""Who needs somebody: days without energy, days of weakness, and who waits."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, timedelta

import pytest

from custom_components.bright_side.engine.attention import (
    COMPARABLE,
    Attention,
    Need,
    attention,
)
from custom_components.bright_side.engine.monitor import REPORT_DAYS
from custom_components.bright_side.engine.plant import Plant

from .test_engine_monitor import run_day
from .test_engine_plant import NORTH, ROOF, WALL

# Around the day on which the clocks go forward.
TODAY = date(2027, 3, 30)
GROUPS = {"roof": ("a", "b", "c"), "shed": ("x",), "wall": ()}
SUN = {"a": 1200, "b": 1100, "c": 1000, "x": 900, "wall": 800}
DEAD = {**SUN, "c": 0}
# The whole roof delivers too little to compare anybody.
DARK = {**SUN, "a": COMPARABLE - 1, "b": 10, "c": 0}


def judge(
    *days: Mapping[str, int],
    problems: Mapping[str, Mapping[str, float]] | None = None,
    groups: Mapping[str, tuple[str, ...]] = GROUPS,
    snoozed: Mapping[str, str] | None = None,
) -> Attention:
    """``days`` are those before today, yesterday first."""
    dated = [
        ((TODAY - timedelta(days=n)).isoformat(), day)
        for n, day in enumerate(days, start=1)
    ]
    return attention(dated, problems or {}, groups, TODAY.isoformat(), snoozed or {})


def nothing(days: int, panel: str = "c") -> tuple[Need, ...]:
    return (Need("roof", panel, "nothing", days=days),)


def test_nothing_for_two_days_is_not_enough() -> None:
    assert judge(DEAD, DEAD) == Attention((), 0, 3)
    assert judge(DEAD, DEAD, SUN) == Attention((), 3, 3)


def test_nothing_for_three_days_and_more() -> None:
    assert judge(DEAD, DEAD, DEAD) == Attention(nothing(3), 3, 3)
    assert judge(*[DEAD] * 5, SUN, DEAD) == Attention(nothing(5), 3, 3)


def test_a_panel_that_delivers_again_is_not_listed() -> None:
    assert judge({**SUN, "c": 1}, *[DEAD] * 9).needs == ()


def test_what_a_dead_panel_draws_is_no_energy() -> None:
    assert judge(*[{**DEAD, "c": -3}] * 3).needs == nothing(3)


@pytest.mark.parametrize("gap", [DARK, {}, {"x": 900}])
def test_a_day_without_enough_light_or_any_value_neither_counts_nor_interrupts(
    gap: dict[str, int],
) -> None:
    assert judge(DEAD, gap, DEAD) == Attention((), 0, 3)
    assert judge(gap, DEAD, gap, gap, DEAD, DEAD) == Attention(nothing(3), 3, 3)


def test_the_day_counts_from_the_limit_on() -> None:
    limit = {"a": COMPARABLE, "b": 10, "c": 0}
    assert judge(limit, limit, limit).needs == nothing(3)


def test_a_silent_surface_is_not_the_fault_of_its_panels() -> None:
    silent = {**SUN, "a": 0, "b": 0, "c": 0}
    assert judge(*[silent] * 9) == Attention((), 0, 3)
    # Snow on everything does not make anybody well who was dead before.
    assert judge(*[silent] * 9, DEAD, DEAD, DEAD).needs == nothing(3)


def test_a_missing_value_is_not_zero() -> None:
    unknown = {k: v for k, v in SUN.items() if k != "c"}
    # It cannot be judged, and nobody says that it is well.
    assert judge(*[unknown] * 9) == Attention((), 2, 3)
    assert judge(DEAD, unknown, DEAD, DEAD) == Attention((), 2, 3)
    assert judge(unknown, DEAD, DEAD, DEAD) == Attention((), 2, 3)
    assert judge(DEAD, DEAD, DEAD, unknown, DEAD).needs == nothing(3)


def test_today_is_not_finished() -> None:
    days = [((TODAY - timedelta(days=n)).isoformat(), DEAD) for n in range(3)]
    assert attention(days, {}, GROUPS, TODAY.isoformat(), {}).needs == ()


def test_surfaces_are_judged_on_their_own() -> None:
    groups = {"roof": ("a", "b"), "back": ("c", "d")}
    day = {"a": 900, "b": 0, "c": 20, "d": 0}
    result = judge(day, day, day, groups=groups)
    assert result == Attention(nothing(3, "b"), 2, 4)


def test_a_lone_panel_is_never_listed() -> None:
    day = {"x": 0, "wall": 0, "a": 900}
    groups = {"shed": ("x",), "wall": ()}
    problems = {"shed": {"x": 1.0}}
    assert judge(day, day, day, groups=groups, problems=problems) == Attention((), 0, 0)
    assert judge(groups={}) == Attention((), 0, 0)


def test_weak_needs_no_statistics() -> None:
    weak = (Need("roof", "b", "weak", loss=0.6),)
    assert judge(problems={"roof": {"b": 0.6}}) == Attention(weak, 1, 3)


def test_both_kinds_nothing_first_and_each_panel_once() -> None:
    result = judge(DEAD, DEAD, DEAD, problems={"roof": {"a": 0.6, "c": 1.0}})
    assert result == Attention((*nothing(3), Need("roof", "a", "weak", loss=0.6)), 3, 3)


def test_a_removed_panel_is_not_listed() -> None:
    groups = {"roof": ("a", "b")}
    result = judge(DEAD, DEAD, DEAD, groups=groups, problems={"roof": {"c": 1.0}})
    assert result == Attention((), 2, 2)


@pytest.mark.parametrize(
    ("ago", "hidden"), [(0, True), (6, True), (7, False), (-1, False)]
)
def test_set_aside_for_seven_days(ago: int, hidden: bool) -> None:
    snoozed = {
        p: (TODAY - timedelta(days=ago)).isoformat() for p in ("a", "b", "c", "gone")
    }
    result = judge(DEAD, DEAD, DEAD, problems={"roof": {"a": 0.6}}, snoozed=snoozed)
    assert [n.panel for n in result.needs] == ([] if hidden else ["c", "a"])
    # Only "b", which was set aside too but has recovered, is said to be well.
    assert (result.compared, result.total) == (1 if hidden else 3, 3)


def test_old_days_are_not_read_without_need() -> None:
    read = []

    def days():
        for n in range(1, 1000):
            read.append(n)
            yield (TODAY - timedelta(days=n)).isoformat(), DEAD if n < 6 else SUN

    assert attention(days(), {}, GROUPS, TODAY.isoformat(), {}).needs == nothing(5)
    assert len(read) == 6


@pytest.mark.parametrize("shade", [False, True])
def test_weak_for_a_day_or_for_some_hours_is_not_listed(shade: bool) -> None:
    plant = Plant((ROOF, NORTH, WALL))
    for number in range(REPORT_DAYS + 3):
        once = {"p0": 0.2} if number == 2 and not shade else None
        run_day(plant, number, once, shaded_at_noon={"p0": 0.25} if shade else None)
    groups = {s.id: s.panels for s in plant.surfaces}
    day = {p: 1000 for p in ROOF.panels} | {"p0": 200}
    result = judge(day, day, day, problems=plant.monitor.problems(), groups=groups)
    assert result == Attention((), len(ROOF.panels), len(ROOF.panels))
