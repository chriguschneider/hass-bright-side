"""The days of the history: hours of an evening, and how they are stored."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from custom_components.bright_side.engine.forecast import Step, energy
from custom_components.bright_side.engine.history import (
    KEEP,
    Day,
    History,
    evening_hours,
)

from .synthetic import LATITUDE, LONGITUDE, sun

QUARTER = timedelta(minutes=15)
TODAY = "2028-12-31"
LAST = date.fromisoformat(TODAY)


def bounds(zone: str, day: date) -> tuple[datetime, datetime]:
    """The local midnights around a day, in local time as Home Assistant has them."""
    start, end = (
        datetime(d.year, d.month, d.day, tzinfo=ZoneInfo(zone))
        for d in (day, day + timedelta(days=1))
    )
    return start, end


def steps(start: datetime, end: datetime, length: timedelta = QUARTER) -> list[Step]:
    """Two surfaces that deliver more the higher the sun stands."""
    out = []
    begin, end = start.astimezone(UTC), end.astimezone(UTC)
    while begin < end:
        watts = max(sun(begin + length / 2).elevation, 0) * 20
        surfaces = {"roof": watts, "wall": watts / 2}
        out.append(Step(begin, begin + length, dict(surfaces), surfaces))
        begin += length
    return out


def hours_of(forecast: list[Step], start: datetime, end: datetime):
    return evening_hours(forecast, start, end, LATITUDE, LONGITUDE)


@pytest.mark.parametrize("length", [QUARTER, timedelta(hours=1)])
@pytest.mark.parametrize(
    ("zone", "day", "count"),
    [
        ("Europe/London", date(2026, 6, 21), 24),
        ("Europe/London", date(2026, 3, 29), 23),
        ("Europe/London", date(2026, 10, 25), 25),
        # Here the sun of Greenwich is high at local midnight.
        ("Pacific/Auckland", date(2026, 9, 27), 23),
        ("Pacific/Auckland", date(2026, 4, 5), 25),
        # Not a whole hour from UTC, and half an hour more or less.
        ("Australia/Lord_Howe", date(2026, 4, 5), 25),
        ("Australia/Lord_Howe", date(2026, 10, 4), 24),
    ],
)
def test_the_hours_of_a_local_day(
    zone: str, day: date, count: int, length: timedelta
) -> None:
    start, end = bounds(zone, day)
    around = steps(start - timedelta(hours=3), end + timedelta(hours=3), length)
    hours = hours_of(around, start, end)
    assert hours is not None
    assert len(hours) == count
    whole = energy(around, start, end, LATITUDE, LONGITUDE)
    assert whole is not None
    assert sum(hours) == pytest.approx(whole.total)
    # Every hour for itself, counted from midnight in real time.
    first = start.astimezone(UTC)
    for n in (0, 2, count // 2):
        part = energy(
            around,
            first + timedelta(hours=n),
            first + timedelta(hours=n + 1),
            LATITUDE,
            LONGITUDE,
        )
        assert part is not None
        assert hours[n] == pytest.approx(part.total)


def test_a_day_with_a_gap_has_no_hours() -> None:
    start, end = bounds("Europe/London", date(2026, 6, 21))
    whole = steps(start, end)
    noon = len(whole) // 2
    assert hours_of(whole[:noon] + whole[noon + 1 :], start, end) is None
    assert hours_of(whole[:noon], start, end) is None
    assert hours_of([], start, end) is None
    # Without the sun nothing is missing (ADR-0006).
    assert hours_of(whole[4:-4], start, end) == hours_of(whole, start, end)


def test_a_plant_without_surfaces_has_no_hours() -> None:
    start, end = bounds("Europe/London", date(2026, 6, 21))
    bare = [Step(s.start, s.end, {}, {}) for s in steps(start, end)]
    assert hours_of(bare, start, end) is None


def reread(history: History) -> History:
    again, damaged = History.from_dict(json.loads(json.dumps(history.as_dict())))
    assert damaged == 0
    return again


DAYS = {
    "2028-12-24": Day(),
    "2028-12-25": Day(forecast=(0,) * 8 + (120, 0, 340) + (0,) * 13),
    "2028-12-26": Day(forecast=(5,) * 23),
    "2028-12-27": Day(forecast=(0,) * 25, recalculated=True),
    "2028-12-28": Day(panels={"b": 7, "a": 0}),
    "2028-12-29": Day(panels={"c": 9}, other=1200),
    "2028-12-30": Day(other=5),
    "2028-12-31": Day((0,) * 23 + (1,), {"a": 1, "c": 3}, 0, True),
}


def test_round_trip() -> None:
    history = History()
    for day, value in DAYS.items():
        assert history.put(day, value, TODAY)
        assert not history.put(day, value, TODAY)
    for kept in (history, reread(history)):
        assert {day: kept.day(day) for day in DAYS} == DAYS
        assert len(kept) == len(DAYS)
        assert kept.first == "2028-12-24"
    assert history.day("2028-01-01") == Day()
    assert History().first is None


def test_measured_is_the_sum_of_what_is_known() -> None:
    assert Day().measured is None
    assert Day(panels={"a": 0}).measured == 0
    assert Day(panels={"a": 3, "b": 4}, other=5).measured == 12
    assert Day(other=5).measured == 5


def test_only_a_day_that_has_not_begun_is_predicted() -> None:
    history = History()
    day = "2026-06-22"
    assert history.predict(day, [0, 10.4, 20.6], "2026-06-21")
    assert not history.predict(day, [0, 10.1, 20.9], "2026-06-21")
    assert history.day(day).forecast == (0, 10, 21)
    assert history.predict(day, [0, 11, 21], "2026-06-21")
    for today in (day, "2026-06-23"):
        assert not history.predict(day, [1, 2, 3], today)
    assert history.day(day) == Day(forecast=(0, 11, 21))


def test_a_forecast_keeps_what_else_is_known_about_the_day() -> None:
    history = History()
    history.put("2026-06-22", Day((1,), {"a": 5}, 2, True), "2026-06-21")
    history.predict("2026-06-22", [3], "2026-06-21")
    assert history.day("2026-06-22") == Day((3,), {"a": 5}, 2, False)


def test_days_before_the_year_before_last_go() -> None:
    history = History()
    for day in ("2024-12-31", "2025-01-01", "2026-12-31"):
        history.put(day, Day(other=1), "2026-12-31")
    assert history.first == "2024-12-31"
    history.predict("2027-01-02", [1], "2027-01-01")
    assert history.first == "2025-01-01"
    assert len(history) == 3


def full(panels: int) -> History:
    """Three years of a large plant, and tomorrow."""
    history = History()
    units = [f"{n:032x}" for n in range(panels)]
    # Long summer days all year round, 12 kW and 2.3 kWh per panel.
    value = Day(
        (0,) * 5 + (12345,) * 16 + (0,) * 3, dict.fromkeys(units, 2345), 12345, True
    )
    for n in range(KEEP, -1, -1):
        history.put((LAST - timedelta(days=n - 1)).isoformat(), value, TODAY)
    return history


def test_at_most_1096_days() -> None:
    history = full(1)
    assert len(history) == KEEP == 1096
    # With a leap year and tomorrow it would be one more.
    assert history.first == "2026-01-02"
    assert history.day("2029-01-01").forecast is not None


def test_three_years_of_sixty_panels_stay_below_500_kb() -> None:
    """The budget of ADR-0014."""
    assert len(json.dumps(full(60).as_dict())) < 500_000


@pytest.mark.parametrize(
    ("day", "row"),
    [
        ("2026-06-31", "5:1"),
        ("20260620", "5:1"),
        ("damaged", "5:1"),
        ("2026-06-20", None),
        ("2026-06-20", 5),
        ("2026-06-20", "1,2,3"),
        ("2026-06-20", "5:1,x"),
        ("2026-06-20", "5:1,,2"),
        ("2026-06-20", "-1:1,2"),
        ("2026-06-20", "0:"),
        ("2026-06-20", "24:1,2"),
        ("2026-06-20", "999999999999:"),
        ("2026-06-20", "5:nan"),
        ("2026-06-20", "5:1;1,2,3"),
        ("2026-06-20", "5:1;1.5"),
        ("2026-06-20", "5:1;;x"),
        ("2026-06-20", "5:1;;;x"),
        ("2026-06-20", "5:1;;;r;"),
    ],
)
def test_a_damaged_day_is_dropped_on_its_own(day: str, row: object) -> None:
    good = {"2026-06-19": "5:1;2,3", "2026-06-21": "6:1;,3;4;r"}
    stored = {"units": ["a", "b"], "days": {**good, day: row}}
    history, damaged = History.from_dict(stored)
    assert damaged == 1
    assert history.as_dict() == {"units": ["a", "b"], "days": good}
    assert history.day("2026-06-21") == Day((0,) * 6 + (1,), {"b": 3}, 4, True)


@pytest.mark.parametrize(
    "stored",
    [[], {}, {"units": []}, {"units": "ab", "days": {}}, {"units": [1], "days": {}}]
    + [{"units": [], "days": []}],
)
def test_something_else_is_no_history(stored: object) -> None:
    with pytest.raises((AttributeError, KeyError, TypeError)):
        History.from_dict(stored)
