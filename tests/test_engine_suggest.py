"""The suggestion for the battery (ADR-0016), with invented houses.

The brute force at the end is written on its own: it counts every hour again and
tries every plan, over few hours and coarse shares.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from itertools import product
from random import Random
from zoneinfo import ZoneInfo

import pytest

from custom_components.bright_side import battery_advice
from custom_components.bright_side.battery_advice import (
    Memo,
    Wanted,
    advice,
    daily_prices,
)
from custom_components.bright_side.engine.balance import Flow
from custom_components.bright_side.engine.money import money
from custom_components.bright_side.engine.reserve import Battery, Coming, outlook
from custom_components.bright_side.engine.suggest import (
    LOSS,
    SELF,
    Priced,
    act,
    suggest,
)
from custom_components.bright_side.flows import Setting

HOUR = timedelta(hours=1)
START = datetime(2026, 3, 10, 0, tzinfo=UTC)
# 10 kWh, half full, 10 % reserve, 5 kW.
BATTERY = Battery(
    capacity=10_000, charge=5000, reserve=1000, charging=5000, discharging=5000
)


def battery(charge: float, reserve: float = 1000) -> Battery:
    return Battery(10_000, charge, reserve, 5000, 5000)


def coming(sun: list[float], house: list[float], start=START) -> list[Coming]:
    return [
        Coming(start + n * HOUR, start + (n + 1) * HOUR, s, h)
        for n, (s, h) in enumerate(zip(sun, house, strict=True))
    ]


def priced(
    hours: list[Coming], buy: list[float] | float, sell: list[float] | float
) -> list[Priced]:
    def of(given, n):
        return given[n] if isinstance(given, list) else given

    return [Priced(h, of(buy, n), of(sell, n)) for n, h in enumerate(hours)]


def cheap_night_dear_evening(count: int = 24) -> list[Priced]:
    """0.10 until 6, 0.40 from 17 to 21, and no sun: a winter day."""
    hours = coming([0] * count, [500] * count)
    buy = [
        0.1 if n % 24 < 6 else 0.4 if 17 <= n % 24 < 21 else 0.25 for n in range(count)
    ]
    return priced(hours, buy, 0.05)


def check_limits(given: Battery, hours: list[Priced], plan) -> None:
    """Never below the reserve, above the capacity or faster than it can."""
    charge = given.charge
    for hour, action in zip(hours, plan, strict=True):
        moved = act(given, hour.coming, charge, action)
        length = (hour.coming.end - hour.coming.start) / HOUR
        assert moved.charge <= max(given.capacity, charge) + 1e-6
        assert moved.charge >= min(given.reserve, charge) - 1e-6
        assert moved.battery <= given.charging * length + 1e-6
        assert -moved.battery <= given.discharging * length + 1e-6
        assert moved.imported >= 0 and moved.exported >= 0
        charge = moved.charge


def test_a_cheap_night_and_a_dear_evening() -> None:
    hours = cheap_night_dear_evening()
    empty = battery(1000)
    found = suggest(empty, hours)
    assert found is not None
    assert found.stretches[0].action == "charge"
    assert found.stretches[0].start < START + 6 * HOUR
    assert found.stretches[0].end <= START + 6 * HOUR
    assert len(found.stretches) <= 2
    assert found.gain > 0.2
    check_limits(empty, hours, found.plan)


def test_a_dear_hour_to_sell_in() -> None:
    hours = priced(
        coming([0] * 12, [200] * 12),
        0.25,
        [0.05] * 8 + [0.9, 0.9] + [0.05] * 2,
    )
    full = battery(10_000)
    found = suggest(full, hours)
    assert found is not None
    sold = [s for s in found.stretches if s.action == "sell"]
    assert [(s.start, s.end) for s in sold] == [(START + 8 * HOUR, START + 10 * HOUR)]
    assert sold[0].energy > 3000
    check_limits(full, hours, found.plan)


@pytest.mark.parametrize("charge", [1000, 5000, 10_000])
@pytest.mark.parametrize(("buy", "sell"), [(0.3, 0.1), (0.3, 0.3 * 0.85)])
def test_flat_prices_suggest_nothing(charge: float, buy: float, sell: float) -> None:
    sun = [0] * 7 + [1500] * 10 + [0] * 7
    hours = priced(coming(sun * 2, [600] * 48), buy, sell)
    assert suggest(battery(charge), hours) is None


def test_where_feeding_in_brings_the_buying_price_nothing_is_sold() -> None:
    """Every round through the battery only loses then: keeping is all there is."""
    sun = [0] * 7 + [1500] * 10 + [0] * 7
    found = suggest(battery(10_000), priced(coming(sun * 2, [600] * 48), 0.3, 0.3))
    assert found is None or {s.action for s in found.stretches} == {"keep"}


@pytest.mark.parametrize("charge", [1000, 5000, 10_000])
def test_nothing_bought_is_sold_again(charge: float) -> None:
    """Cheap to buy first and dear to sell later, or the other way round."""
    for buy, sell in (
        ([0.05] * 6 + [0.4] * 6, [0.02] * 8 + [1.5] * 4),
        ([0.4] * 6 + [0.05] * 6, [1.5] * 4 + [0.02] * 8),
    ):
        hours = priced(coming([0] * 12, [300] * 12), buy, sell)
        found = suggest(battery(charge), hours)
        # Empty, with the dear hours first, there is nothing worth saying.
        assert found is not None or (charge == 1000 and buy[0] > sell[-1])
        if found is None:
            continue
        assert not _both(found.plan)
        assert len({s.action for s in found.stretches} & {"sell", "charge"}) <= 1


def test_a_charged_battery_feeds_nothing_into_the_grid_by_itself() -> None:
    """So a plan that charges cannot sell what it bought, as reserve.py has it."""
    sun = [0, 3000, 0, 8000, 100, 0]
    hours = coming(sun, [500] * 6)
    for charge in (1000, 5000, 10_000):
        for hour in outlook(battery(charge), hours).hours:
            given = sun[(hour.start - START) // HOUR]
            assert hour.exported <= max(given - 500, 0)
    for hour, action in product(hours, (("self", 0), ("keep", 0), ("charge", 1))):
        moved = act(battery(9000), hour, 9000, action)
        assert moved.exported <= max(hour.sun - hour.house, 0)


def test_a_sunny_day() -> None:
    """More sun than the battery takes: nothing to buy."""
    sun = [0] * 6 + [4000] * 12 + [0] * 6
    hours = priced(coming(sun * 2, [500] * 48), 0.3, 0.1)
    assert suggest(battery(2000), hours) is None


def test_a_full_battery_is_not_charged_and_an_empty_one_not_sold() -> None:
    hours = cheap_night_dear_evening(4)
    assert suggest(battery(10_000), hours) is None
    evening = priced(coming([0] * 4, [200] * 4), 0.25, [0.9, 0.05, 0.05, 0.05])
    assert suggest(battery(1000), evening) is None


def test_the_reserve_is_kept() -> None:
    hours = priced(coming([0] * 6, [100] * 6), 0.25, [0.05, 0.9, 0.9, 0.05, 0.05, 0.05])
    careful = battery(10_000, reserve=6000)
    found = suggest(careful, hours)
    assert found is not None
    assert found.stretches[0].energy <= 4000
    check_limits(careful, hours, found.plan)


def test_nothing_is_emptied_only_because_the_hours_end() -> None:
    hours = priced(coming([0] * 3, [0] * 3), 0.3, 0.2)
    assert suggest(battery(10_000), hours) is None
    # A buying price of nothing does not make what is left worthless either.
    free = priced(coming([0] * 3, [0] * 3), [0.0, 0.3, 0.3], 0.2)
    found = suggest(battery(10_000), free)
    assert found is None or all(s.action != "sell" for s in found.stretches)


def test_the_hour_that_runs_is_named_whole() -> None:
    half = Coming(START + HOUR / 2, START + HOUR, 0, 100)
    hours = priced([half, *coming([0] * 3, [100] * 3, START + HOUR)], 0.25, 0.05)
    hours[0] = Priced(half, 0.25, 2.0)
    found = suggest(battery(10_000), hours)
    assert found is not None
    assert found.stretches[0].start == START
    assert found.stretches[0].energy <= 2500


def test_by_itself_is_worth_what_reserve_and_money_say() -> None:
    sun = [0] * 7 + [2500] * 10 + [0] * 7
    hours = cheap_night_dear_evening()
    hours = [
        Priced(Coming(p.coming.start, p.coming.end, s, 700), p.buy, p.sell)
        for p, s in zip(hours, sun, strict=True)
    ]
    charge = BATTERY.charge
    ahead = outlook(BATTERY, [h.coming for h in hours])
    for hour, expected in zip(hours, ahead.hours, strict=True):
        moved = act(BATTERY, hour.coming, charge, (SELF, 0.0))
        assert moved.charge == pytest.approx(expected.charge)
        assert moved.imported == pytest.approx(expected.imported)
        assert moved.exported == pytest.approx(expected.exported)
        charge = moved.charge


@pytest.mark.parametrize(("day", "count"), [((3, 29), 23), ((10, 25), 25)])
def test_days_of_23_and_25_hours(day: tuple[int, int], count: int) -> None:
    zone = ZoneInfo("Europe/London")
    first = datetime(2026, *day, tzinfo=zone).astimezone(UTC)
    after = datetime(2026, day[0], day[1] + 1, tzinfo=zone).astimezone(UTC)
    assert (after - first) / HOUR == count
    hours = coming([0] * count, [300] * count, first)
    # The price of an hour goes by the clock.
    daily = {n: 0.1 if n < 5 else 0.5 if 17 <= n < 20 else 0.25 for n in range(24)}
    wanted = Wanted(
        Setting(entity="sensor.buy"), Setting(fixed=0.05), None, None, daily, {}, False
    )
    said = advice(wanted, battery(1000), hours, [12, 12], first, zone)
    assert said["state"] == "suggest"
    start = datetime.fromisoformat(said["stretches"][0]["start"]).astimezone(zone)
    assert start.hour < 5


def test_the_median_of_the_same_hour() -> None:
    zone = ZoneInfo("Europe/London")
    start = datetime(2026, 3, 1, tzinfo=UTC)

    def mean(at: datetime, _end: datetime) -> float | None:
        days = (at - start).days
        # At 7 only two days are known; the dear day at 8 does not move much.
        if at.hour == 7 and days > 1:
            return None
        return 9.0 if days == 6 and at.hour == 8 else 0.2 + days / 100

    found = daily_prices(mean, start, start + timedelta(days=7), zone)
    assert 7 not in found
    assert found[8] == pytest.approx(0.23)
    assert found[9] == pytest.approx(0.23)


def wanted(**changes) -> Wanted:
    given = {
        "buy": Setting(fixed=0.25),
        "sell": Setting(entity="sensor.sell"),
        "buy_now": 0.25,
        "sell_now": 0.05,
        "buy_daily": {},
        "sell_daily": dict.fromkeys(range(24), 0.05),
        "late": False,
    }
    return Wanted(**given | changes)


@pytest.mark.parametrize(
    ("missing", "change"),
    [
        ("house", {"hours": None}),
        ("battery", {"battery": None}),
        ("late", {"wanted": wanted(late=True)}),
        ("prices", {"wanted": wanted(sell=Setting())}),
        ("price_history", {"wanted": wanted(sell_daily={0: 0.1})}),
        ("forecast", {"hours": []}),
        ("forecast", {"hours": coming([0, None], [100, 100])}),
        ("usual", {"hours": coming([0, 0], [100, None])}),
        ("usual", {"usual": [12, 2]}),
    ],
)
def test_what_is_missing_is_said(missing: str, change: dict) -> None:
    given = {
        "wanted": wanted(),
        "battery": BATTERY,
        "hours": coming([0, 0], [100, 100]),
        "usual": [12, 12],
    } | change
    said = advice(
        given["wanted"], given["battery"], given["hours"], given["usual"], START, UTC
    )
    assert said == {
        "state": "unknown",
        "missing": missing,
        "gain": None,
        "stretches": [],
    }


def test_the_search_runs_again_only_when_something_changed(monkeypatch) -> None:
    searched = []
    monkeypatch.setattr(
        battery_advice, "suggest", lambda *given: searched.append(given)
    )
    memo = Memo()

    def ask(minute: int, charge: float = 5000, sun: float = 0, sell: float = 0.05):
        # The running hour: what is left of it, in energy too.
        rest = 1 - minute / 60
        hours = [
            Coming(START + minute * HOUR / 60, START + HOUR, sun * rest, 600 * rest),
            *coming([0], [600], START + HOUR),
        ]
        given = wanted(sell_now=sell)
        advice(given, battery(charge), hours, [12, 12], START + HOUR * 0.99, UTC, memo)
        return len(searched)

    assert ask(1) == 1
    assert ask(2) == 1
    assert ask(40, charge=5040) == 1
    assert ask(41, charge=5100) == 2
    assert ask(42, charge=5100, sun=900) == 3
    assert ask(43, charge=5100, sun=900, sell=0.5) == 4


# --- Against every plan there is -----------------------------------------------

_CHOICES = (
    ("self", 0),
    ("keep", 0),
    ("sell", 0.5),
    ("sell", 1),
    ("charge", 0.5),
    ("charge", 1),
)


def _count(given: Battery, hours: list[Priced], plan) -> float:
    """The worth of a plan, counted again from the description in ADR-0016."""
    charge, value = given.charge, 0.0
    lost = LOSS * max(0, *(max(h.buy, h.sell) for h in hours))
    for hour, (mode, share) in zip(hours, plan, strict=True):
        over = hour.coming.sun - hour.coming.house
        room, usable = given.capacity - charge, max(charge - given.reserve, 0)
        into = min(max(over, 0), given.charging, room)
        out = min(max(-over, 0), given.discharging, usable)
        alone = out
        if mode == "keep":
            out = 0
        if mode == "charge":
            into, out = max(into, min(share * given.charging, room)), 0
        if mode == "sell" and over <= 0:
            into, out = 0, max(out, min(share * given.discharging, usable))
        grid = over - into + out
        charge += into - out
        flow = Flow(
            house=hour.coming.house, imported=max(-grid, 0), exported=max(grid, 0)
        )
        paid = money(flow, hour.buy, hour.sell)
        value += paid.earned - paid.cost - into / 1000 * lost
        # Selling out of the store loses too, beyond what it does by itself.
        value -= (
            max(out - alone, 0) / 1000 * max(hour.sell, 0) * LOSS * (mode == "sell")
        )
    left = min((h.buy for h in hours if h.buy > 0), default=0) * (1 - LOSS)
    return value + max(charge - given.reserve, 0) / 1000 * left


def _stretches(given: Battery, hours: list[Priced], plan) -> int:
    """Runs of one mode; an hour that changes nothing belongs to none."""
    charge, found, before = given.charge, 0, "self"
    for hour, action in zip(hours, plan, strict=True):
        moved = act(given, hour.coming, charge, action)
        alone = act(given, hour.coming, charge, ("self", 0))
        mode = "self" if abs(moved.battery - alone.battery) < 1 else action[0]
        found += mode != "self" and mode != before
        before, charge = mode, moved.charge
    return found


def _both(plan) -> bool:
    """Buying from the grid and selling from the battery in one plan."""
    return {"sell", "charge"} <= {mode for mode, _ in plan}


@pytest.mark.parametrize("seed", range(25))
def test_against_brute_force(seed: int) -> None:
    random = Random(seed)
    given = battery(random.choice([1000, 3000, 7000, 10_000]))
    hours = priced(
        coming(
            [random.choice([0, 0, 2000, 5000]) for _ in range(5)],
            [random.choice([200, 1000, 3000]) for _ in range(5)],
        ),
        [random.choice([0.1, 0.25, 0.5]) for _ in range(5)],
        [random.choice([-0.05, 0.05, 0.2, 0.6]) for _ in range(5)],
    )
    nothing = [("self", 0)] * 5
    alone = _count(given, hours, nothing)
    best = max(
        _count(given, hours, plan)
        for plan in product(_CHOICES, repeat=5)
        if _stretches(given, hours, plan) <= 2 and not _both(plan)
    )
    found = suggest(given, hours)
    if found is None:
        # Nothing said although something would clearly have been worth it.
        assert best - alone < max(0.3, 0.1 * abs(alone))
        return
    check_limits(given, hours, found.plan)
    assert _stretches(given, hours, found.plan) <= 2
    assert not _both(found.plan)
    assert _count(given, hours, found.plan) - alone == pytest.approx(found.gain)
    assert found.gain >= 0.2
    # The steps of the search and what it tidies away cost a little.
    assert found.gain >= best - alone - 0.1
