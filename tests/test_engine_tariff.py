"""The coming prices in the attributes of a price sensor (ADR-0016).

Every list here is invented, in the shape of one that integrations hand out.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from custom_components.bright_side.engine.tariff import known_prices, tolerance

ZONE = ZoneInfo("Europe/Zurich")
HOUR = timedelta(hours=1)
QUARTER = timedelta(minutes=15)
TODAY = date(2027, 1, 2)
TOMORROW = date(2027, 1, 3)
# Quarter past ten, local.
NOW = datetime(2027, 1, 2, 10, 15, tzinfo=ZONE)


def price(at: datetime) -> float:
    """A price of its own for every hour."""
    local = at.astimezone(ZONE)
    return round(0.10 + local.hour / 100 + (local.day - 2) / 5, 4)


NOW_SAYS = str(price(NOW))


def steps(day: date, length: timedelta = HOUR) -> list[datetime]:
    """The starts of a local day, with the offset of that moment."""
    at = datetime(day.year, day.month, day.day, tzinfo=ZONE).astimezone(UTC)
    after = day + timedelta(days=1)
    end = datetime(after.year, after.month, after.day, tzinfo=ZONE).astimezone(UTC)
    found = []
    while at < end:
        found.append(at.astimezone(ZONE))
        at += length
    return found


def later(at: datetime, length: timedelta = HOUR) -> datetime:
    return (at.astimezone(UTC) + length).astimezone(ZONE)


def nord_pool() -> dict:
    return {
        f"raw_{name}": [
            {"start": at, "end": later(at), "value": price(at)} for at in steps(day)
        ]
        for name, day in (("today", TODAY), ("tomorrow", TOMORROW))
    } | {
        # Only numbers: nobody says of which hour.
        "today": [price(at) for at in steps(TODAY)],
        "unit": "kWh",
    }


def entsoe() -> dict:
    def listed(day: date) -> list[dict]:
        return [{"time": str(at), "price": price(at)} for at in steps(day)]

    return {
        "prices_today": listed(TODAY),
        "prices_tomorrow": listed(TOMORROW),
        "prices": listed(TODAY) + listed(TOMORROW),
        "avg_price": 0.2,
    }


def epex_spot() -> dict:
    return {
        "data": [
            {
                "start_time": at.isoformat(),
                "end_time": later(at).isoformat(),
                "price_per_kwh": price(at),
            }
            for day in (TODAY, TOMORROW)
            for at in steps(day)
        ]
    }


def tibber() -> dict:
    return {
        name: [
            {"startsAt": at.isoformat(), "total": price(at), "level": "NORMAL"}
            for at in steps(day)
        ]
        for name, day in (("today", TODAY), ("tomorrow", TOMORROW))
    }


def octopus() -> dict:
    return {
        "rates": [
            {
                "start": at,
                "end": later(at, HOUR / 2),
                "value_inc_vat": price(at),
                "value_exc_vat": round(price(at) / 1.05, 4),
            }
            for day in (TODAY, TOMORROW)
            for at in steps(day, HOUR / 2)
        ]
    }


def quarters() -> dict:
    """Quarter hours around the price of their hour."""
    spread = (-0.003, -0.001, 0.001, 0.003)
    return {
        name: [
            {
                "start": at.isoformat(),
                "end": later(at, QUARTER).isoformat(),
                "price": round(price(at) + spread[at.minute // 15], 4),
            }
            for at in steps(day, QUARTER)
        ]
        for name, day in (("today", TODAY), ("tomorrow", TOMORROW))
    }


def pairs() -> dict:
    return {
        "prices": [
            [at.isoformat(), price(at)]
            for day in (TODAY, TOMORROW)
            for at in steps(day)
        ]
    }


def hourly() -> dict:
    return {
        "hourly": [
            {
                "start_time": at.isoformat(),
                "end_time": later(at).isoformat(),
                "price_rp": price(at),
            }
            for day in (TODAY, TOMORROW)
            for at in steps(day)
        ]
    }


def expected(*days: date, first: datetime = NOW) -> dict[datetime, float]:
    start = first.replace(minute=0, second=0, microsecond=0).astimezone(UTC)
    return {
        at.astimezone(UTC): price(at)
        for day in days
        for at in steps(day)
        if at.astimezone(UTC) >= start
    }


def same(found: dict, wanted: dict) -> None:
    assert list(sorted(found)) == sorted(wanted)
    assert found == pytest.approx(wanted)


@pytest.mark.parametrize(
    "shape",
    [nord_pool, entsoe, epex_spot, tibber, octopus, quarters, pairs, hourly],
    ids=lambda shape: shape.__name__,
)
def test_every_shape(shape: Callable[[], dict]) -> None:
    same(known_prices(shape(), NOW_SAYS, NOW, ZONE), expected(TODAY, TOMORROW))


def test_the_quarter_that_runs_is_enough() -> None:
    """A sensor of quarter hours says the quarter, not the mean of the hour."""
    said = str(round(price(NOW) - 0.001, 4))
    found = known_prices(quarters(), said, NOW, ZONE)
    same(found, expected(TODAY, TOMORROW))


def test_the_field_that_fits_the_state_is_taken() -> None:
    without_vat = str(round(price(NOW) / 1.05, 4))
    found = known_prices(octopus(), without_vat, NOW, ZONE)
    at = NOW.replace(minute=0).astimezone(UTC)
    assert found[at] == pytest.approx(round(price(NOW) / 1.05, 4))


@pytest.mark.parametrize(
    "factor", [100, 1000, 1.2], ids=["hundredths", "megawatts", "other price"]
)
def test_another_unit_or_price_is_left_alone(factor: float) -> None:
    said = str(round(price(NOW) * factor, 4))
    assert known_prices(nord_pool(), said, NOW, ZONE) == {}


def test_a_list_of_yesterday_is_left_alone() -> None:
    later_on = NOW + timedelta(days=3)
    assert known_prices(nord_pool(), str(price(later_on)), later_on, ZONE) == {}


def test_a_list_without_times_is_not_guessed() -> None:
    attributes = {
        "today": [price(NOW)] * 24,
        "hours": [{"hour": n, "price": price(NOW)} for n in range(24)],
        "days": [{"start": "2027-01-02", "price": price(NOW)}],
    }
    assert known_prices(attributes, NOW_SAYS, NOW, ZONE) == {}


def test_tomorrow_alone_proves_nothing() -> None:
    tomorrow = {"raw_tomorrow": nord_pool()["raw_tomorrow"]}
    assert known_prices(tomorrow, NOW_SAYS, NOW, ZONE) == {}


def test_a_list_of_another_price_is_not_added() -> None:
    """Another field name, or other values for hours that are known."""
    attributes = nord_pool() | {
        "raw_other": [
            {"start": at, "end": later(at), "value": price(at) * 2}
            for at in steps(TODAY) + steps(TOMORROW)
        ],
        "forecast": [
            {"start": at, "end": later(at), "price": 9.0} for at in steps(TOMORROW)
        ],
    }
    same(known_prices(attributes, NOW_SAYS, NOW, ZONE), expected(TODAY, TOMORROW))


def test_two_lists_of_tomorrow_that_disagree_say_nothing_about_it() -> None:
    attributes = nord_pool() | {
        "raw_feed_in": [
            {"start": at, "end": later(at), "value": 0.01} for at in steps(TOMORROW)
        ]
    }
    same(known_prices(attributes, NOW_SAYS, NOW, ZONE), expected(TODAY))


def test_a_gap_stays_a_gap() -> None:
    attributes = quarters()
    # One quarter of 14:00 is missing, and the price of one of 16:00.
    del attributes["today"][14 * 4 + 1]
    at = next(
        item
        for item in attributes["today"]
        if item["start"].startswith("2027-01-02T16:30")
    )
    at["price"] = None
    found = known_prices(attributes, NOW_SAYS, NOW, ZONE)
    wanted = expected(TODAY, TOMORROW)
    for clock in (14, 16):
        del wanted[datetime(2027, 1, 2, clock, tzinfo=ZONE).astimezone(UTC)]
    same(found, wanted)


@pytest.mark.parametrize(
    ("day", "hours"), [(date(2027, 3, 28), 23), (date(2027, 10, 31), 25)]
)
def test_the_day_the_clocks_change(day: date, hours: int) -> None:
    rows = [
        {"start": at.isoformat(), "price": n / 100}
        for n, at in enumerate(steps(day))
    ]
    now = steps(day)[0]
    found = known_prices({"prices": rows}, "0.0", now, ZONE)
    assert len(found) == hours
    assert [found[at] for at in sorted(found)] == [n / 100 for n in range(hours)]


def test_times_without_a_zone_when_the_clocks_go_back() -> None:
    day = date(2027, 10, 31)
    rows = [
        [at.replace(tzinfo=None).isoformat(), n / 100]
        for n, at in enumerate(steps(day))
    ]
    found = known_prices({"prices": rows}, "0.0", steps(day)[0], ZONE)
    assert [found[at] for at in sorted(found)] == [n / 100 for n in range(25)]


def test_a_zone_half_an_hour_off() -> None:
    """An hour of UTC then takes half of two entries, and needs both."""
    zone = ZoneInfo("Asia/Kolkata")
    start = datetime(2027, 1, 2, tzinfo=zone)
    rows = [[(start + n * HOUR).isoformat(), 1.0 + n % 2] for n in range(24)]
    found = known_prices({"prices": rows}, "2.0", start + 1.5 * HOUR, zone)
    assert set(found.values()) == {1.5}
    assert all(at.minute == 0 for at in found)


@pytest.mark.parametrize(
    "attributes",
    [
        {},
        {"a": "text", "b": 3, "c": [], "d": [1, 2], "e": [{"name": "x"}]},
        # Prices of days, not of hours.
        {"a": [["2027-01-01 00:00", 1.0], ["2027-01-02 00:00", 1.0]]},
        # Two prices for one time.
        {"a": [["2027-01-02 10:00", 1.0], ["2027-01-02 10:00", 2.0]]},
        {"a": [{"start": "2027-01-02 10:00", "end": "2027-01-02 18:00", "value": 1}]},
        {"a": [{"start": "2027-01-02 10:00", "value": True}]},
        {"a": [{"start": "2027-01-02 10:00", "rank": 1}]},
    ],
)
def test_what_is_no_list_of_prices(attributes: dict) -> None:
    assert known_prices(attributes, "1", NOW, ZONE) == {}


def test_a_state_that_is_no_number() -> None:
    assert known_prices(nord_pool(), "unknown", NOW, ZONE) == {}


@pytest.mark.parametrize(
    ("state", "floor", "allowed"),
    [
        # Half of the last decimal of a rounded state.
        ("0.253", 0.0005, 0.0005),
        ("0.25", 0.0005, 0.005),
        # Never more than 2 %: "0.3" is not 0.34.
        ("0.3", 0.0005, 0.006),
        ("25", 0.05, 0.5),
        # Never less than the floor, also at a price of nothing or less.
        ("0.0", 0.0005, 0.0005),
        ("0.250000", 0.0005, 0.0005),
        ("-0.05", 0.0005, 0.001),
    ],
)
def test_how_far_a_state_may_be(state: str, floor: float, allowed: float) -> None:
    assert tolerance(state, floor) == pytest.approx(allowed)
