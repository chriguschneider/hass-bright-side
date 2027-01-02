"""House, grid, battery and money without Home Assistant (ADR-0015)."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from itertools import product

import pytest

from custom_components.bright_side.engine.balance import (
    MAY_LACK,
    Flow,
    flow,
    total,
    total_flow,
)
from custom_components.bright_side.engine.consumption import PAST_DAYS, usual
from custom_components.bright_side.engine.energy_days import DayEnergy, EnergyDays
from custom_components.bright_side.engine.history import KEEP
from custom_components.bright_side.engine.money import Money, money, paid_off
from custom_components.bright_side.engine.reserve import Battery, Coming, outlook

from .test_engine_history import full

ONE_DAY = timedelta(days=1)
HOUR = timedelta(hours=1)
NOW = datetime(2026, 6, 21, 12, tzinfo=UTC)

# --- Where the power comes from ----------------------------------------------


def parts(value: Flow) -> tuple[float | None, float | None, float | None]:
    return value.from_sun, value.from_battery, value.from_grid


def test_sun_first_then_battery_then_grid() -> None:
    # 1000 W of sun, 300 from the battery, 200 bought.
    value = flow(1000, 1500, {0: (200, 0)}, {0: (300, 0)}, True)
    assert parts(value) == (1000, 300, 200)


def test_the_house_follows_from_the_others() -> None:
    value = flow(3000, None, {0: (0, 1200)}, {0: (0, 800)}, False)
    assert value.house == 1000
    assert parts(value) == (1000, 0, 0)
    assert (value.exported, value.charged) == (1200, 800)


def test_without_a_battery_there_is_none_to_wait_for() -> None:
    value = flow(500, None, {0: (700, 0)}, None, False)
    assert value.house == 1200
    assert parts(value) == (500, None, 700)
    assert value.charged is None


@pytest.mark.parametrize(
    ("grid", "battery"), [(None, None), ({}, None), ({0: (1, 0)}, {})]
)
def test_the_house_is_unknown_while_one_of_them_is(grid, battery) -> None:
    value = flow(500, None, grid, battery, False)
    assert value.house is None
    assert parts(value) == (None, None, None)


def test_a_house_with_a_sensor_but_no_grid_leaves_a_rest() -> None:
    value = flow(500, 800, None, None, True)
    assert parts(value) == (500, None, None)


def test_grid_into_the_battery_and_back_out_passes_the_house_by() -> None:
    # At noon: the grid charges the battery, the sun carries the house.
    value = flow(500, 400, {0: (1000, 0)}, {0: (0, 1100)}, True)
    assert parts(value) == (400, 0, 0)
    # At night the battery sells and carries the house.
    value = flow(0, 500, {0: (0, 2500)}, {0: (3000, 0)}, True)
    assert parts(value) == (0, 500, 0)


def test_both_ways_within_an_hour_are_kept() -> None:
    # Half an hour of 2000 W and half an hour of clouds; the house takes 1000.
    grid = {0: (0, 1000), 1: (1000, 0)}
    value = flow(1000, 1000, grid, None, True)
    assert (value.imported, value.exported) == (500, 500)
    assert parts(value) == (500, None, 500)
    # The same with a battery that takes what is over.
    value = flow(1000, 1000, {0: (0, 0), 1: (1000, 0)}, {0: (0, 1000), 1: (0, 0)}, True)
    assert parts(value) == (500, 0, 500)


def test_sensors_that_do_not_agree_never_give_nonsense() -> None:
    """No part is negative and together they are never more than the house."""
    levels = (0, 40, 900, 5000)
    for sun, house, gi, go, bi, bo in product(levels, repeat=6):
        for measured in (True, False):
            value = flow(
                sun, house if measured else None, {0: (gi, go)}, {0: (bi, bo)}, measured
            )
            assert value.house >= 0
            given = parts(value)
            assert min(given) >= 0
            assert sum(given) <= value.house + 1e-6
            assert value.from_sun <= sun


def test_what_the_meter_bought_is_not_cut() -> None:
    """The panels say more than arrives: sun and battery give way, not the grid."""
    value = flow(600, 1000, {0: (700, 0)}, {0: (200, 0)}, True)
    assert parts(value) == pytest.approx((225, 75, 700))
    assert parts(flow(600, 1000, {0: (1200, 0)}, None, True)) == (0, None, 1000)


def test_a_negative_house_is_none_used() -> None:
    assert flow(0, -3, {0: (0, 0)}, None, True).house == 0
    assert flow(100, None, {0: (0, 400)}, None, False).house == 0


def test_a_day_may_lack_an_hour_or_two_but_not_more() -> None:
    assert total([1.0] * 22 + [None] * MAY_LACK) == 22
    assert total([1.0] * 21 + [None] * (MAY_LACK + 1)) is None
    assert total([None]) is None
    assert total([]) is None
    day = total_flow([Flow(house=2, imported=None)] * 24)
    assert (day.house, day.imported) == (48, None)


# --- The usual consumption ----------------------------------------------------


def flat(wh: float) -> dict[int, float]:
    return dict.fromkeys(range(24), wh)


def test_the_weekday_gives_the_shape_and_the_last_week_the_height() -> None:
    today = date(2026, 6, 18)  # a Thursday
    past = {today - n * ONE_DAY: flat(100) for n in range(1, PAST_DAYS + 1)}
    for week in range(1, 6):
        # Thursdays somebody cooks at noon.
        past[today - week * 7 * ONE_DAY] = flat(100) | {12: 1300}
    value = usual(past, today, today)
    assert (value.weekdays, value.recent) == (5, 7)
    # The height of the last week: six plain days and one Thursday.
    height = (6 * 2400 + 3600) / 7
    assert sum(value.hours.values()) == pytest.approx(height)
    assert value.hours[12] == pytest.approx(13 * value.hours[11])
    # Tomorrow is a plain Friday of the same height.
    tomorrow = usual(past, today + ONE_DAY, today)
    assert tomorrow.hours[12] == pytest.approx(height / 24)
    assert tomorrow.weekdays == 5


def test_fewer_days_give_what_there_is() -> None:
    today = date(2026, 6, 18)
    assert usual({}, today, today).hours == {}
    # Yesterday alone: also the shape.
    value = usual({today - ONE_DAY: flat(200)}, today, today)
    assert value.hours == pytest.approx(flat(200))
    assert (value.weekdays, value.recent) == (0, 1)
    # Away from home for two weeks: only an old weekday.
    value = usual({today - 21 * ONE_DAY: flat(70)}, today, today)
    assert value.hours == flat(70)
    assert (value.weekdays, value.recent) == (1, 0)
    # Today itself is not over and does not count.
    assert usual({today: flat(70)}, today, today).hours == {}


def test_a_missing_hour_does_not_lower_the_day() -> None:
    today = date(2026, 6, 18)
    past = {today - n * ONE_DAY: flat(100) for n in range(1, PAST_DAYS + 1)}
    del past[today - 2 * ONE_DAY][5], past[today - 7 * ONE_DAY][5]
    assert usual(past, today, today).hours == pytest.approx(flat(100))
    # One nobody knows stays unknown.
    for hours in past.values():
        hours.pop(5, None)
    assert 5 not in usual(past, today, today).hours


def test_a_house_that_used_nothing_divides_by_nothing() -> None:
    today = date(2026, 6, 18)
    past = {today - n * ONE_DAY: flat(0) for n in range(1, PAST_DAYS + 1)}
    assert usual(past, today, today).hours == flat(0)


@pytest.mark.parametrize("today", [date(2028, 2, 29), date(2027, 1, 1)])
def test_leap_day_and_new_year(today: date) -> None:
    past = {today - n * ONE_DAY: flat(100) for n in range(1, PAST_DAYS + 1)}
    for day in (today, today + ONE_DAY):
        value = usual(past, day, today)
        assert (value.weekdays, value.recent) == (5, 7)


# --- The battery --------------------------------------------------------------


def coming(*hours: tuple[float | None, float | None], start: datetime = NOW):
    return [
        Coming(start + n * HOUR, start + (n + 1) * HOUR, sun, house)
        for n, (sun, house) in enumerate(hours)
    ]


def test_full_then_empty() -> None:
    battery = Battery(5000, 3000, 1000, charging=2000, discharging=3000)
    value = outlook(
        battery, coming((3000, 1000), (1000, 1000), (1500, 500), (0, 2000), (0, 4000))
    )
    assert value.full_at == NOW + HOUR
    assert [h.exported for h in value.hours] == [0, 0, 1000, 0, 0]
    # 2000 Wh are left above the reserve; the battery gives 3000 W at most.
    assert value.empty_at == NOW + 4 * HOUR + timedelta(minutes=40)
    assert [h.charge for h in value.hours] == [5000, 5000, 5000, 3000, 1000]
    assert value.hours[-1].imported == 2000


def test_the_greatest_power_limits_both_ways() -> None:
    battery = Battery(10000, 5000, 0, charging=1000, discharging=500)
    value = outlook(battery, coming((4000, 0), (0, 2000)))
    assert value.hours[0].exported == 3000
    assert value.hours[1].imported == 1500
    assert (value.full_at, value.empty_at) == (None, None)


def test_a_battery_that_is_full_or_empty_is_so_now() -> None:
    full = Battery(5000, 5000, 500, 2000, 2000)
    assert outlook(full, coming((0, 0))).full_at == NOW
    # Below its reserve, and nothing is taken from it.
    low = Battery(5000, 300, 500, 2000, 2000)
    value = outlook(low, coming((0, 400)))
    assert value.empty_at == NOW
    assert value.hours[0].charge == 300
    assert value.hours[0].imported == 400


def test_the_outlook_ends_at_the_first_gap() -> None:
    battery = Battery(5000, 3000, 1000, 2000, 2000)
    value = outlook(battery, coming((0, 100), (None, 100), (0, 100)))
    assert len(value.hours) == 1
    assert outlook(battery, coming((0, None))).hours == ()


def test_part_of_an_hour() -> None:
    battery = Battery(5000, 4500, 0, 2000, 2000)
    half = [Coming(NOW + HOUR / 2, NOW + HOUR, sun=1000, house=0)]
    value = outlook(battery, half)
    assert value.full_at == NOW + timedelta(minutes=45)
    assert value.hours[0].exported == 500


def test_a_house_without_a_battery() -> None:
    value = outlook(None, coming((3000, 1000), (0, 500)))
    assert [(h.exported, h.imported, h.charge) for h in value.hours] == [
        (2000, 0, None),
        (0, 500, None),
    ]


# --- Money --------------------------------------------------------------------


def test_cost_earned_and_saved() -> None:
    hour = Flow(house=3000, imported=1000, exported=500)
    assert money(hour, 0.25, 0.1) == Money(0.25, 0.05, 0.5)
    # What a price is missing for is unknown; nothing bought costs nothing.
    assert money(hour, None, 0.1) == Money(None, 0.05, None)
    assert money(Flow(house=800, imported=0, exported=0), None, None) == Money(
        0, 0, None
    )
    assert money(Flow(), 0.25, 0.1) == Money()


def test_charging_from_the_grid_pays_back_later() -> None:
    night = money(Flow(house=200, imported=2200, exported=0), 0.1, 0.05)
    evening = money(Flow(house=2000, imported=0, exported=0), 0.3, 0.05)
    assert night.saved == pytest.approx(-0.2)
    assert night.saved + evening.saved == pytest.approx(0.4)


def year(today: date, value: float, days: int = 365) -> dict[date, float]:
    return {today - n * ONE_DAY: value for n in range(1, days + 1)}


def test_paid_off_by_what_a_year_brought() -> None:
    today = date(2027, 3, 1)
    since = today - 365 * ONE_DAY
    value = paid_off(7300, since, today, year(today, 2.0), year(today, 9000.0))
    assert value.brought == pytest.approx(730)
    assert value.days == 365
    assert value.estimated == 0
    assert value.share == pytest.approx(0.1)
    assert value.about == today + 3285 * ONE_DAY


def test_the_days_before_are_estimated_by_the_sun() -> None:
    today = date(2027, 7, 1)
    since = today - 1000 * ONE_DAY
    sun = year(today, 5000.0)
    # A bright month: twice the sun, and twice the money of a mean day.
    sun |= year(today, 10000.0, 30)
    mean = (335 * 5000 + 30 * 10000) / 365
    value = paid_off(10_000, since, today, year(today, 4.0, 30), sun)
    assert value.estimated == pytest.approx(970 * mean * 4 / 10000)
    assert value.about > today


def test_paid_off_is_unknown_without_a_year_of_sun() -> None:
    today = date(2027, 7, 1)
    value = paid_off(
        10_000,
        today - 400 * ONE_DAY,
        today,
        year(today, 4.0, 60),
        year(today, 9000.0, 60),
    )
    assert (value.brought, value.days) == (240, 60)
    assert (value.estimated, value.share, value.about) == (None, None, None)
    # Nothing at all is known, or the plant starts tomorrow.
    assert paid_off(10_000, None, today, {}, {}).share is None
    assert paid_off(10_000, today + ONE_DAY, today, {}, {}).share == 0


def test_a_plant_that_is_paid_off_needs_no_date() -> None:
    today = date(2027, 7, 1)
    value = paid_off(100, None, today, year(today, 2.0), year(today, 9000.0))
    assert value.share > 1
    assert value.about is None
    # Without a start nobody knows how many days are missing.
    value = paid_off(1000, None, today, year(today, 2.0), year(today, 9000.0))
    assert (value.brought, value.share, value.about) == (730, None, None)
    # One that brings nothing never is.
    value = paid_off(100, None, today, year(today, 0.0), year(today, 9000.0))
    assert value.about is None


# --- The days that are kept ---------------------------------------------------

DAY = DayEnergy(9000, 1000, 4000, 3000, 2800, 6000, 2500, 500, 27, 32, 216)


def test_a_day_comes_back_as_it_was() -> None:
    days = EnergyDays()
    assert days.put("2026-06-20", DAY, "2026-06-21")
    assert not days.put("2026-06-20", DAY, "2026-06-21")
    some = DayEnergy(house=0, saved=-5)
    assert days.put("2026-06-19", some, "2026-06-21")
    # Nothing known is nothing to keep.
    assert not days.put("2026-06-18", DayEnergy(), "2026-06-21")
    back, damaged = EnergyDays.from_dict(days.as_dict())
    assert damaged == 0
    assert list(back) == ["2026-06-19", "2026-06-20"]
    assert back.day("2026-06-20") == DAY
    assert back.day("2026-06-19") == some
    assert back.day("2026-06-18") == DayEnergy()
    assert DAY.brought == 248
    assert some.brought is None


def test_damaged_days_are_left_out_and_longer_ones_are_read() -> None:
    days, damaged = EnergyDays.from_dict(
        {"2026-06-20": "1,2,x", "2026-6-1": "1", "2026-06-19": 7, "2026-06-18": "5"}
        | {"2026-06-17": ",".join(["1"] * 20)}
    )
    assert damaged == 3
    assert days.day("2026-06-18") == DayEnergy(house=5)
    assert days.day("2026-06-17").saved == 1
    # What is no list of days at all, and a file from before.
    assert EnergyDays.from_dict("?")[1] == 1
    assert EnergyDays.from_dict(None)[1] == 0


def test_three_years_are_kept() -> None:
    days = EnergyDays()
    first = date(2024, 1, 1)
    for n in range(KEEP):
        day = (first + n * ONE_DAY).isoformat()
        days.put(day, DAY, day)
    assert len(days) == KEEP
    assert "2024-02-29" in days
    days.put("2027-01-01", DAY, "2027-01-01")
    assert next(iter(days)) == "2025-01-01"


def test_three_years_with_sixty_panels_stay_below_600_kb() -> None:
    """The budget of ADR-0015: both parts of the file together."""
    largest = DayEnergy(*[99_999] * 8, 9999, 9999, 9999, 1)
    row = {(date(2026, 1, 2) + n * ONE_DAY).isoformat(): largest for n in range(KEEP)}
    days = EnergyDays()
    for day, value in row.items():
        days.put(day, value, day)
    together = full(60).as_dict() | {"energy": days.as_dict()}
    assert len(json.dumps(together)) < 600_000
