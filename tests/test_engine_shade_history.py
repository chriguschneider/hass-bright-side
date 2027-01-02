"""Shade is learned from hourly means of an invented plant with an obstacle."""

from __future__ import annotations

import json
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from math import radians, sin, sqrt

import pytest

from custom_components.bright_side.engine.clearsky import clear_sky_dni
from custom_components.bright_side.engine.horizon import Horizon
from custom_components.bright_side.engine.plant import Plant, Readings, Surface
from custom_components.bright_side.engine.shade_history import PastHour, ShadeHistory
from custom_components.bright_side.engine.shading import KEEP_DAYS, ShadingMap, bin_key
from custom_components.bright_side.engine.sun import Sun

from .synthetic import AMBIENT, LATITUDE, LONGITUDE, NOON, power, sun

PANELS = ("p1", "p2", "p3", "p4")
ROOF = Surface(id="roof", azimuth=180, tilt=35, peak_power=1600, panels=PANELS)
BACK = Surface(id="back", azimuth=0, tilt=35, peak_power=2000)
WALL = Surface(id="wall", azimuth=180, tilt=90, peak_power=1000)
PLANT = (ROOF, BACK, WALL)
UNITS = (*PANELS, "back", "wall")
HOUR = timedelta(hours=1)
# A tree takes this much of the beam from p1 until the sun has passed it.
TREE, TREE_ENDS = 0.7, 150


def past_hour(start: datetime, clear: float = 0.95) -> PastHour:
    """What the sensors deliver on average, the sun moving all the while."""
    moments = 20
    total = dict.fromkeys(UNITS, 0.0)
    for n in range(moments):
        where = sun(start + HOUR * (n + 0.5) / moments)
        if where.elevation <= 0:
            continue
        dni = clear * clear_sky_dni(where)
        dhi = 70 * sqrt(sin(radians(where.elevation)))
        behind = 1 - TREE if where.azimuth < TREE_ENDS else 1.0
        for p in PANELS:
            reach = behind if p == "p1" else 1.0
            total[p] += power(ROOF, where, dni, dhi, reach, peak=400) / moments
        for s in (BACK, WALL):
            total[s.id] += power(s, where, dni, dhi) / moments
    return PastHour(
        start=start,
        day=start.date().isoformat(),
        readings=Readings(
            surfaces={"back": total["back"], "wall": total["wall"]},
            panels={p: total[p] for p in PANELS},
            ambient=AMBIENT,
        ),
    )


def hours(first: date, days: int) -> Iterator[PastHour]:
    start = datetime(first.year, first.month, first.day, tzinfo=UTC)
    return (past_hour(start + n * HOUR) for n in range(24 * days))


def learner(
    surfaces: tuple[Surface, ...] = PLANT, units: tuple[str, ...] = UNITS
) -> ShadeHistory:
    return ShadeHistory(surfaces, units, LATITUDE, LONGITUDE)


def with_readings(hour: PastHour, **values) -> PastHour:
    return replace(hour, readings=replace(hour.readings, **values))


def at(hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 6, 21, hour, minute, tzinfo=UTC)


# --- What it finds ----------------------------------------------------------


@pytest.mark.parametrize("first", [date(2026, 3, 1), date(2026, 6, 1)])
def test_the_tree_is_found_and_nothing_else(first: date) -> None:
    history = learner()
    history.learn(hours(first, 30))
    found = history.maps["p1"]
    shaded = free = 0
    for key, share in found.blocked().items():
        if len(found.as_dict()[key]["history"]) < 4:
            # Too few days; at the edge of the year's path the light grazes.
            continue
        azimuth = 10 * int(key.split("/")[0])
        # The hour in which the sun passes the edge holds both sides of it, and
        # its value goes to all of its bins.
        if azimuth + 10 <= TREE_ENDS - 20:
            assert share == pytest.approx(TREE, abs=0.1), key
            shaded += 1
        elif azimuth >= TREE_ENDS + 10:
            assert share == pytest.approx(0, abs=0.05), key
            free += 1
    assert shaded >= 8
    assert free >= 12
    for unit in ("p2", "p3", "p4", "back", "wall"):
        assert history.maps[unit].known_bins > 10
        assert max(history.maps[unit].blocked().values()) < 0.05, unit


def test_a_live_map_says_the_same() -> None:
    """Both ways of learning share one rule, so their maps can be joined."""
    plant, history = Plant(PLANT), learner()
    for day in ("2026-06-19", "2026-06-20"):
        start = datetime.fromisoformat(day).replace(tzinfo=UTC)
        for n in range(24 * 12):
            hour = past_hour(start + n * HOUR / 12)
            where = sun(hour.start + HOUR / 2)
            plant.evaluate(where, hour.readings, day)
        history.learn(hours(date.fromisoformat(day), 1))
    live, past = plant.shading["p2"].blocked(), history.maps["p2"].blocked()
    assert set(past) <= set(live)
    for key, share in past.items():
        assert share == pytest.approx(live[key], abs=0.05)


def test_the_horizon_counts_step_by_step() -> None:
    """The sun comes over the skyline of the wall in the middle of an hour."""
    # In March the back roof sees no direct sun, so the two tell the light well.
    start = datetime(2026, 3, 15, 10, tzinfo=UTC)
    edge = sun(start + HOUR / 2).azimuth
    skyline = Horizon(((0.0, 89.0), (edge, 89.0), (edge + 0.01, 0.0), (360.0, 0.0)))
    wall = replace(WALL, horizon=skyline)
    half = 0.0
    for quarter in (0.25, 0.75):
        where = sun(start + HOUR * quarter)
        dhi = 70 * sqrt(sin(radians(where.elevation)))
        half += power(wall, where, 0.95 * clear_sky_dni(where), dhi) / 2
    hour = past_hour(start)
    hour = with_readings(hour, surfaces={**hour.readings.surfaces, "wall": half})
    # Only these two tell the light, so a wrong weight shows at once.
    seen = learner((replace(ROOF, used_for_light=False), BACK, wall))
    assert seen.learn([hour])
    for b in seen.maps["p2"].as_dict().values():
        assert b["total"] / b["count"] == pytest.approx(1, abs=0.05)


# --- Hours that are left out ------------------------------------------------


def test_a_good_hour_counts() -> None:
    history = learner()
    assert history.learn([past_hour(at(11))]) == 1
    assert set(history.maps) == set(UNITS)


def test_low_sun_is_left_out() -> None:
    """By the sun at half past, also when it is higher at the end."""
    low = next(
        start
        for n in range(60 * 8)
        if 5.5 < sun((start := at(0) + timedelta(minutes=n)) + HOUR / 2).elevation < 6
    )
    assert sun(low + HOUR).elevation > 8
    history = learner()
    # So much light that only the sun can be the reason.
    bright = with_readings(
        past_hour(low), surfaces={"back": 100, "wall": 100}, panels={"p1": 200}
    )
    assert history.learn([bright]) == 0
    assert history.maps == {}


def test_a_full_battery_is_left_out() -> None:
    hour = with_readings(past_hour(at(11)), curtailed=True)
    assert learner().learn([hour]) == 0


@pytest.mark.parametrize(
    ("ratio", "counts"), [(0.74, 0), (0.76, 1), (1.0, 1), (1.29, 1), (1.31, 0)]
)
def test_panels_that_do_not_match_the_input_are_left_out(
    ratio: float, counts: int
) -> None:
    hour = past_hour(at(11))
    total = sum(hour.readings.panels.values()) + sum(hour.readings.surfaces.values())
    assert learner().learn([replace(hour, pv_input=total / ratio)]) == counts


def test_the_input_is_only_compared_where_it_can_be() -> None:
    hour = past_hour(at(11))
    # Not configured, and too little to compare.
    assert learner().learn([hour, replace(hour, pv_input=300)]) == 2
    # Without one of the panels the sum is not known.
    silent = with_readings(hour, panels={**hour.readings.panels, "p4": None})
    assert learner().learn([replace(silent, pv_input=9000)]) == 1
    # Then the sensor of the surface steps in, where there is one.
    both = with_readings(silent, surfaces={**hour.readings.surfaces, "roof": 1000.0})
    assert learner().learn([replace(both, pv_input=9000)]) == 0


@pytest.mark.parametrize(
    ("when", "clear", "counts"),
    [
        # Noon in June: half of a clear sky is more than 300 W/m².
        (at(12), 0.47, 0),
        (at(12), 0.53, 1),
        # A winter morning: 300 W/m² is more than half of it.
        (datetime(2026, 12, 21, 9, tzinfo=UTC), 0.55, 0),
        (datetime(2026, 12, 21, 9, tzinfo=UTC), 0.9, 1),
    ],
)
def test_too_little_direct_light_is_left_out(
    when: datetime, clear: float, counts: int
) -> None:
    usual = clear_sky_dni(sun(when + HOUR / 2))
    assert (clear * usual > 300) is (when.month == 6 or counts == 1)
    assert learner().learn([past_hour(when, clear)]) == counts


def test_without_two_directions_nothing_is_learned() -> None:
    history = learner((ROOF,), PANELS)
    assert history.learn([past_hour(at(11))]) == 0


@pytest.mark.parametrize("value", [None, 0.0, -2.0, 5.0])
def test_a_silent_or_covered_panel_is_not_shaded(value: float | None) -> None:
    """Nothing, or less than half of the indirect light."""
    hour = past_hour(at(11))
    hour = with_readings(hour, panels={**hour.readings.panels, "p1": value})
    history = learner()
    assert history.learn([hour]) == 1
    assert "p1" not in history.maps
    assert "p2" in history.maps


def test_only_the_panels_that_were_asked_for() -> None:
    history = learner(units=("p2",))
    history.learn([past_hour(at(11))])
    assert set(history.maps) == {"p2"}


# --- Where an hour goes -----------------------------------------------------


def steps(start: datetime) -> dict[str, int]:
    """In how many of the twelve steps the sun stood in each bin."""
    found: dict[str, int] = {}
    for n in range(12):
        key = bin_key(sun(start + HOUR * (n + 0.5) / 12))
        found[key] = found.get(key, 0) + 1
    return found


def test_an_hour_over_two_bins_fills_both_by_time() -> None:
    start = at(6)
    expected = {key: n for key, n in steps(start).items() if n >= 3}
    assert len(expected) >= 2
    history = learner()
    history.learn([past_hour(start)])
    bins = history.maps["back"].as_dict()
    assert {key: b["count"] for key, b in bins.items()} == expected
    assert len({round(b["total"] / b["count"], 3) for b in bins.values()}) == 1


def test_fewer_than_three_steps_fill_nothing() -> None:
    start = next(
        s
        for n in range(8 * 60)
        if {1, 2} & set(steps(s := at(8) + timedelta(minutes=n)).values())
    )
    short = {key for key, n in steps(start).items() if n < 3}
    history = learner()
    assert history.learn([past_hour(start)]) == 1
    assert short
    assert not short & set(history.maps["p2"].as_dict())


def test_a_day_in_a_bin_is_the_mean_weighted_by_time() -> None:
    shading = ShadingMap()
    where = Sun(180, 40)
    shading.learn(where, "a", 1.0, 9)
    shading.learn(where, "a", 0.2, 3)
    shading.learn(where, "b", 0.8, 4)
    assert shading.transmission(where) == pytest.approx(0.8)
    assert shading.as_dict()["18/6"]["history"] == [0.8]


# --- Joined with what was learned live --------------------------------------

WHERE = Sun(180, 40)
KEY = bin_key(WHERE)


def days(prefix: str, *values: float) -> ShadingMap:
    shading = ShadingMap()
    for n, value in enumerate(values):
        shading.learn(WHERE, f"{prefix}{n}", value)
    return shading


PAST = [round(0.1 + n / 100, 2) for n in range(12)]


def known(shading: ShadingMap) -> list[float]:
    b = shading.as_dict()[KEY]
    return (
        [*b["history"], round(b["total"] / b["count"], 3)]
        if b["count"]
        else (b["history"])
    )


def test_the_past_fills_an_empty_map() -> None:
    live = ShadingMap()
    live.add_past(days("past", *PAST))
    assert known(live) == PAST[-KEEP_DAYS:]
    assert live.transmission(WHERE) == pytest.approx(PAST[-5])
    # The first live day comes after them and pushes out the oldest.
    live.learn(WHERE, "live", 1.0)
    live.learn(WHERE, "next", 1.0)
    assert known(live) == [*PAST[-8:], 1.0, 1.0]


def test_the_past_stands_before_three_live_days() -> None:
    live = days("live", 0.7, 0.8, 0.9)
    running = live.as_dict()[KEY]
    live.add_past(days("past", *PAST))
    # The running day is the last of the three and is left alone.
    assert known(live)[-9:] == [*PAST[-6:], 0.7, 0.8, 0.9]
    after = live.as_dict()[KEY]
    assert {k: after[k] for k in ("day", "total", "count")} == {
        k: running[k] for k in ("day", "total", "count")
    }
    # It goes on counting for its day.
    live.learn(WHERE, "live2", 0.7)
    assert known(live)[-1] == pytest.approx(0.8)
    assert known(live)[-9:-1] == [*PAST[-6:], 0.7, 0.8]


def test_nine_live_days_leave_no_place() -> None:
    values = [0.5 + n / 100 for n in range(KEEP_DAYS + 1)]
    live = days("live", *values)
    before = live.as_dict()
    live.add_past(days("past", *PAST))
    assert live.as_dict() == before


def test_one_day_of_the_past_waits_for_a_second() -> None:
    live = ShadingMap()
    live.add_past(days("past", 0.4))
    assert live.transmission(WHERE) is None
    live.learn(WHERE, "live", 0.6)
    assert live.transmission(WHERE) == pytest.approx(0.5)


def test_bins_of_only_one_side_stay() -> None:
    live = days("live", 0.5, 0.5)
    past = ShadingMap()
    for day in ("a", "b"):
        past.learn(Sun(90, 20), day, 0.3)
    live.add_past(past)
    assert live.blocked() == {KEY: pytest.approx(0.5), "9/3": pytest.approx(0.7)}


def test_the_gain_follows() -> None:
    live, past = ShadingMap(), ShadingMap()
    assert live.gain == 1
    for n in range(30):
        for day in ("a", "b"):
            past.learn(Sun(100 + 10 * (n % 10), 20 + 10 * (n // 10)), day, 0.9)
    live.add_past(past)
    assert live.gain == pytest.approx(0.9)


def test_the_store_keeps_its_format() -> None:
    """What an earlier version reads: the same keys, also without a live day."""
    live = ShadingMap()
    live.add_past(days("past", 0.3, 0.4))
    stored = json.loads(json.dumps(live.as_dict()))
    assert stored == {KEY: {"day": "", "total": 0.0, "count": 0, "history": [0.3, 0.4]}}
    restored = ShadingMap.from_dict(stored)
    assert restored.blocked() == live.blocked()
    restored.learn(WHERE, "live", 0.5)
    assert known(restored) == [0.3, 0.4, 0.5]


# --- Accepted by the owner --------------------------------------------------


def accepted(value: float) -> ShadingMap:
    """A map in which the owner called today's ``value`` normal."""
    shading = ShadingMap()
    shading.learn(WHERE, "today", value)
    assert shading.accept(WHERE, "today")
    return shading


def read_by_beta_3(stored: dict) -> dict[str, tuple[str, float, int, list[float]]]:
    """The fields ``ShadingMap.from_dict`` of v0.1.0-beta.3 takes from a bin."""
    return {
        str(key): (
            str(b["day"]),
            float(b["total"]),
            int(b["count"]),
            [float(v) for v in b["history"]],
        )
        for key, b in stored.items()
    }


def test_an_accepted_bin_is_not_filled_from_the_past() -> None:
    live = accepted(0.4)
    before = live.as_dict()[KEY]
    past = days("past", *PAST)
    past.learn(Sun(90, 20), "a", 0.3)
    past.learn(Sun(90, 20), "b", 0.3)
    live.add_past(past)
    assert live.as_dict()[KEY] == before
    assert live.transmission(WHERE) == pytest.approx(0.4)
    assert live.blocked()["9/3"] == pytest.approx(0.7)


def test_accepted_after_the_past_it_counts_as_before() -> None:
    live = ShadingMap()
    live.add_past(days("past", *PAST))
    live.learn(WHERE, "today", 0.9)
    assert live.accept(WHERE, "today")
    assert live.as_dict()[KEY]["history"] == [0.9, 0.9]
    assert live.transmission(WHERE) == pytest.approx(0.9)


def test_live_days_still_change_an_accepted_bin() -> None:
    """A tree that was felled is noticed; the past stays out all the same."""
    live = accepted(0.2)
    for n in range(KEEP_DAYS):
        live.learn(WHERE, f"live{n}", 1.0)
    assert live.transmission(WHERE) == pytest.approx(1.0)
    before = live.as_dict()
    live.add_past(days("past", *PAST))
    assert live.as_dict() == before


def test_the_acceptance_is_stored() -> None:
    restored = ShadingMap.from_dict(json.loads(json.dumps(accepted(0.4).as_dict())))
    restored.add_past(days("past", *PAST))
    assert restored.transmission(WHERE) == pytest.approx(0.4)
    assert restored.as_dict() == accepted(0.4).as_dict()


def test_a_refused_acceptance_leaves_no_mark() -> None:
    live = days("live", 0.4)
    assert not live.accept(WHERE, "today")
    live.add_past(days("past", *PAST))
    assert known(live) == [*PAST[-KEEP_DAYS:], 0.4]


def test_accepted_without_a_mark_is_filled_as_before() -> None:
    """What was stored before there was a mark."""
    stored = {KEY: {"day": "today", "total": 0.4, "count": 1, "history": [0.4, 0.4]}}
    live = ShadingMap.from_dict(stored)
    assert live.as_dict() == stored
    live.add_past(days("past", *PAST))
    assert known(live) == [*PAST[-7:], 0.4, 0.4, 0.4]


def test_an_earlier_version_reads_an_accepted_map() -> None:
    stored = json.loads(json.dumps(accepted(0.4).as_dict()))
    assert read_by_beta_3(stored) == {KEY: ("today", 0.4, 1, [0.4, 0.4])}


def test_the_light_does_not_see_it() -> None:
    """ADR-0004: learned shade never feeds back."""
    past = learner()
    past.learn(hours(date(2026, 6, 1), 5))
    bare, taught = Plant(PLANT), Plant(PLANT)
    for unit, shading in past.maps.items():
        taught.shading[unit].add_past(shading)
    readings = past_hour(NOON - 4 * HOUR).readings
    where = sun(NOON - 3.5 * HOUR)
    before = bare.evaluate(where, readings, "2026-06-21")
    after = taught.evaluate(where, readings, "2026-06-21")
    assert after.light == before.light
    assert after.facades == before.facades
    assert after.panels["p1"].learned
    assert not before.panels["p1"].learned
    assert after.panels["p1"].expected_power < 0.6 * before.panels["p1"].expected_power
