"""The forecast of the evening before against the day that followed."""

from __future__ import annotations

import json
import math
from datetime import UTC, date, datetime, timedelta

import pytest

from custom_components.bright_side.engine.demand import shading_demand
from custom_components.bright_side.engine.forecast import Step, outlook
from custom_components.bright_side.engine.score import (
    CURTAILED,
    KEEP,
    MISSING,
    WINDOW,
    Day,
    Prediction,
    Scorecard,
    brightest_hours,
    predict,
)

from .synthetic import LATITUDE, LONGITUDE, NIGHT

STEP = timedelta(minutes=5)
SURFACES = ("roof", "wall")
FACADES = ("south", "north")
THRESHOLD = 200
FIRST = date(2026, 6, 1)


def day_of(n: int) -> str:
    return (FIRST + timedelta(days=n)).isoformat()


def live(
    card: Scorecard,
    n: int,
    power: dict[str, float] | None = None,
    facades: dict[str, float] | None = None,
    *,
    curtailed: bool = False,
    pause: tuple[int, int] | None = None,
    silent: str | None = None,
) -> None:
    """One invented day: daylight from 6 to 18 o'clock, a reading every 5 min.

    ``pause`` skips the readings between two hours, ``silent`` lets one
    surface report nothing at noon.
    """
    power = power or {"roof": 1000.0, "wall": 500.0}
    facades = facades or {"south": 400.0, "north": 0.0}
    start = datetime.combine(FIRST + timedelta(days=n), datetime.min.time(), UTC)
    for k in range(24 * 12):
        now = start + STEP * k
        if pause and pause[0] <= now.hour < pause[1]:
            continue
        light = 6 <= now.hour < 18
        reading = {s: (v if light else 0.0) for s, v in power.items()}
        if silent and now.hour == 12:
            reading[silent] = None
        card.observe(
            now,
            day_of(n),
            light,
            reading,
            {f: (v if light else 0.0) for f, v in facades.items()},
            curtailed and now.hour == 12,
            THRESHOLD,
        )


def promise(card: Scorecard, n: int, roof: float = 12000, south: float = 300):
    """The forecast for day ``n``, made the evening before."""
    prediction = Prediction({"roof": roof, "wall": 6000}, {"south": south, "north": 0})
    card.predict(day_of(n), prediction, day_of(n - 1))


def new_card() -> Scorecard:
    return Scorecard(SURFACES, FACADES)


def test_yesterday_is_compared_with_the_evening_before() -> None:
    card = new_card()
    live(card, 0)
    promise(card, 1, roof=13200)
    live(card, 1)
    live(card, 2)  # opens day 2 and closes day 1

    day = card.days[day_of(1)]
    assert day.left_out is None
    # 1000 W and 500 W for twelve hours.
    assert day.surfaces["roof"] == (13200, pytest.approx(12000))
    assert day.surfaces["wall"] == (6000, pytest.approx(6000))

    score = card.score(day_of(2))
    assert score.surfaces["roof"].yesterday == pytest.approx(0.1)
    assert score.surfaces["wall"].yesterday == pytest.approx(0)
    assert score.plant.yesterday == pytest.approx(1200 / 18000)
    assert score.days == 1
    # Day 0 had no forecast.
    assert score.missing == 1
    assert score.yesterday_left_out is None


def test_a_forecast_after_midnight_does_not_count() -> None:
    card = new_card()
    live(card, 0)
    promise(card, 1, roof=12000)
    # A refresh in the morning of the day itself knows better; it is too late.
    card.predict(day_of(1), Prediction({"roof": 1, "wall": 1}, {}), day_of(1))
    live(card, 1)
    live(card, 2)
    assert card.days[day_of(1)].surfaces["roof"][0] == 12000


def test_the_last_forecast_before_midnight_counts() -> None:
    card = new_card()
    promise(card, 1, roof=9000)
    promise(card, 1, roof=12000)
    live(card, 1)
    live(card, 2)
    assert card.days[day_of(1)].surfaces["roof"][0] == 12000


def test_error_over_the_window() -> None:
    card = new_card()
    for n in range(1, WINDOW + 6):
        # Every other day 20 % too much, else 10 % too little.
        promise(card, n, roof=14400 if n % 2 else 10800)
        live(card, n)
    live(card, WINDOW + 6)

    score = card.score(day_of(WINDOW + 6))
    assert score.days == WINDOW
    roof = score.surfaces["roof"]
    assert roof.window == pytest.approx(0.15)
    assert roof.bias == pytest.approx(0.05)
    assert score.surfaces["wall"].window == pytest.approx(0)
    # Older days are kept but no longer count.
    assert len(card.days) == WINDOW + 5


def test_outcomes_per_surface_and_for_the_plant() -> None:
    card = new_card()
    promise(card, 1, roof=24000)
    live(card, 1)
    promise(card, 2)
    live(card, 2, curtailed=True)
    promise(card, 3)
    live(card, 3)
    live(card, 4)
    plant = card.outcomes(None, LATITUDE, LONGITUDE)
    # The throttled day says nothing about the forecast.
    assert [o.day.isoformat() for o in plant] == [day_of(1), day_of(3)]
    assert plant[0].forecast == 30000
    assert plant[0].measured == pytest.approx(18000)
    roof = card.outcomes("roof", LATITUDE, LONGITUDE)
    assert (roof[0].forecast, roof[0].measured) == (24000, pytest.approx(12000))
    # Twice the forecast on nearly the same day of the year: twice as bright.
    assert roof[0].brightness == pytest.approx(2 * roof[1].brightness, rel=0.01)


def test_curtailed_and_missing_days_are_left_out_and_counted() -> None:
    card = new_card()
    for n in range(1, 6):
        promise(card, n)
    live(card, 1)
    live(card, 2, curtailed=True)
    live(card, 3, pause=(10, 11))  # a restart that took an hour
    live(card, 4, silent="wall")
    # Day 5 is never seen: Home Assistant was off.
    live(card, 6)

    days = card.days
    assert days[day_of(1)].left_out is None
    assert days[day_of(2)].left_out == CURTAILED
    assert days[day_of(3)].left_out == MISSING
    assert days[day_of(4)].left_out == MISSING
    assert days[day_of(5)].left_out == MISSING

    score = card.score(day_of(6))
    assert (score.days, score.curtailed, score.missing) == (1, 1, 3)
    assert score.yesterday_left_out == MISSING
    assert score.plant.yesterday is None
    assert score.plant.window == pytest.approx(0)


def curve_day(
    card: Scorecard,
    n: int,
    hole: tuple[int, int] | None = None,
    *,
    restart: bool = False,
) -> None:
    """A smooth day with a reading a minute; ``hole`` silences the roof.

    ``hole`` is the first and last minute of the day without a roof value;
    with ``restart`` the card is saved and restored at its start.
    """
    start = datetime.combine(FIRST + timedelta(days=n), datetime.min.time(), UTC)
    for k in range(24 * 60):
        now = start + timedelta(minutes=k)
        if restart and hole and k == hole[0]:
            again = new_card()
            again.restore(json.loads(json.dumps(card.as_dict())))
            card.__dict__.update(again.__dict__)
        hours = k / 60
        light = 6 <= hours < 18
        roof = 1000 * math.sin(math.pi * (hours - 6) / 12) if light else 0.0
        if hole and hole[0] <= k <= hole[1]:
            roof = None
        card.observe(
            now,
            day_of(n),
            light,
            {"roof": roof, "wall": 500.0 if light else 0.0},
            {"south": 400.0 if light else 0.0, "north": 0.0},
            False,
            THRESHOLD,
        )


def measured_roof(hole: tuple[int, int] | None, *, restart: bool = False) -> Day:
    card = new_card()
    promise(card, 1)
    curve_day(card, 1, hole, restart=restart)
    live(card, 2)
    return card.days[day_of(1)]


@pytest.mark.parametrize("hole", [(600, 600), (600, 618)])
def test_a_short_silence_of_one_surface_is_bridged(hole: tuple[int, int]) -> None:
    whole = measured_roof(None)
    day = measured_roof(hole)
    assert day.left_out is None
    assert day.surfaces["roof"][1] == pytest.approx(whole.surfaces["roof"][1], rel=0.01)


def test_a_long_silence_of_one_surface_spoils_the_day() -> None:
    # 20 missing minutes: 21 between the readings around them.
    assert measured_roof((600, 619)).left_out == MISSING


def test_a_restart_at_noon_with_a_sensor_that_comes_up_later() -> None:
    day = measured_roof((720, 724), restart=True)
    assert day.left_out is None
    assert day.surfaces["roof"][1] == pytest.approx(
        measured_roof(None).surfaces["roof"][1], rel=0.01
    )


@pytest.mark.parametrize("value", [THRESHOLD, THRESHOLD - 0.4])
def test_a_value_on_the_threshold_gives_one_answer_everywhere(value: float) -> None:
    hour = timedelta(hours=1)
    steps = [Step(NIGHT + hour * 12, NIGHT + hour * 13, {}, {}, {"f": value})]
    days = [(NIGHT, NIGHT + 24 * hour)] * 2
    seen = outlook(steps, "f", THRESHOLD, NIGHT, hour, days, LATITUDE, LONGITUDE)
    assert seen.first_sun == NIGHT + hour * 12
    assert shading_demand(value, THRESHOLD, False)

    card = new_card()
    promise(card, 1, south=value)
    live(card, 1, facades={"south": value, "north": 0})
    live(card, 2)
    assert card.score(day_of(2)).facades["south"].hits == 1
    # The same after the day went through the storage.
    again = new_card()
    again.restore(json.loads(json.dumps(card.as_dict())))
    assert again.score(day_of(2)).facades["south"].hits == 1


def test_a_pause_at_night_is_no_gap() -> None:
    card = new_card()
    promise(card, 1)
    live(card, 1, pause=(0, 5))
    live(card, 2)
    assert card.days[day_of(1)].left_out is None


def test_a_pause_into_the_next_morning_spoils_both_days() -> None:
    card = new_card()
    promise(card, 1)
    promise(card, 2)
    live(card, 1, pause=(15, 24))
    live(card, 2, pause=(0, 9))
    live(card, 3)
    assert card.days[day_of(1)].left_out == MISSING
    assert card.days[day_of(2)].left_out == MISSING


@pytest.mark.parametrize(
    ("announced", "seen", "outcome"),
    [
        (300, 400, "hits"),
        (100, 400, "missed"),
        (300, 150, "in_vain"),
        (100, 150, "quiet"),
    ],
)
def test_sun_on_a_facade(announced: float, seen: float, outcome: str) -> None:
    card = new_card()
    promise(card, 1, south=announced)
    live(card, 1, facades={"south": seen, "north": 0})
    live(card, 2)

    rate = card.score(day_of(2)).facades["south"]
    counts = {
        "hits": rate.hits,
        "missed": rate.missed,
        "in_vain": rate.in_vain,
        "quiet": rate.quiet,
    }
    assert counts == {k: int(k == outcome) for k in counts}
    expected = {"hits": 1.0, "missed": 0.0, "in_vain": 0.0, "quiet": None}
    assert rate.rate == expected[outcome]
    # The north facade saw no sun and none was announced.
    assert card.score(day_of(2)).facades["north"].quiet == 1


def test_a_facade_is_judged_by_its_brightest_hour() -> None:
    card = new_card()
    live(card, 0)
    promise(card, 1, south=300)
    start = datetime.combine(FIRST + timedelta(days=1), datetime.min.time(), UTC)
    for k in range(24 * 12):
        now = start + STEP * k
        # One reading of bright sun in a dull hour is a gap in the clouds.
        bright = 500.0 if now.hour == 12 and now.minute == 0 else 100.0
        card.observe(
            now,
            day_of(1),
            True,
            {"roof": 1.0, "wall": 1.0},
            {"south": bright},
            False,
            THRESHOLD,
        )
    live(card, 2)
    assert card.days[day_of(1)].facades["south"][1] == pytest.approx(100 + 400 / 12)
    assert card.score(day_of(2)).facades["south"].in_vain == 1


def test_brightest_hour_of_a_forecast() -> None:
    quarter = timedelta(minutes=15)
    values = [100.0, 300.0, 300.0, 100.0, 250.0, 250.0, 250.0, 250.0]
    steps = [
        Step(NIGHT + quarter * n, NIGHT + quarter * (n + 1), {}, {}, {"f": v})
        for n, v in enumerate(values)
    ]
    assert brightest_hours(steps, NIGHT, NIGHT + timedelta(hours=2)) == {"f": 250}
    # Only the part inside the day counts.
    assert brightest_hours(steps, NIGHT + quarter, NIGHT + 3 * quarter) == {"f": 300}


def test_predict_needs_the_whole_daylight() -> None:
    hour = timedelta(hours=1)
    steps = [
        Step(NIGHT + hour * n, NIGHT + hour * (n + 1), {}, {"s": 100.0}, {"f": 1.0})
        for n in range(24)
    ]
    prediction = predict(steps, NIGHT, NIGHT + 24 * hour, LATITUDE, LONGITUDE)
    assert prediction is not None
    assert prediction.surfaces == {"s": pytest.approx(2400)}
    assert prediction.facades == {"f": pytest.approx(1)}
    noon_gap = steps[:12] + steps[13:]
    assert predict(noon_gap, NIGHT, NIGHT + 24 * hour, LATITUDE, LONGITUDE) is None


def test_survives_a_restart() -> None:
    card = new_card()
    promise(card, 1, roof=13200)
    live(card, 1)
    promise(card, 2)
    # Half of day 2, then a restart a few minutes later.
    start = datetime.combine(FIRST + timedelta(days=2), datetime.min.time(), UTC)
    for k in range(12 * 12):
        light = k >= 6 * 12
        card.observe(
            start + STEP * k,
            day_of(2),
            light,
            {"roof": 1000.0 if light else 0.0, "wall": 500.0 if light else 0.0},
            {"south": 400.0 if light else 0.0, "north": 0.0},
            False,
            THRESHOLD,
        )
    saved = json.loads(json.dumps(card.as_dict()))
    again = new_card()
    again.restore(saved)
    for k in range(12 * 12, 24 * 12):
        light = k < 18 * 12
        again.observe(
            start + STEP * k,
            day_of(2),
            light,
            {"roof": 1000.0 if light else 0.0, "wall": 500.0 if light else 0.0},
            {"south": 400.0 if light else 0.0, "north": 0.0},
            False,
            THRESHOLD,
        )
    live(again, 3)

    assert again.days[day_of(1)].surfaces["roof"] == (13200, pytest.approx(12000))
    day = again.days[day_of(2)]
    assert day.left_out is None
    assert day.surfaces["roof"][1] == pytest.approx(12000)
    assert day.facades["south"] == (300, pytest.approx(400))


def test_a_removed_surface_is_dropped_and_a_new_one_is_empty() -> None:
    card = new_card()
    promise(card, 1)
    live(card, 1)
    live(card, 2)
    changed = Scorecard(("roof", "garage"), FACADES)
    changed.restore(json.loads(json.dumps(card.as_dict())))
    day = changed.days[day_of(1)]
    assert set(day.surfaces) == {"roof"}
    score = changed.score(day_of(2))
    assert score.surfaces["garage"].yesterday is None
    assert score.surfaces["roof"].yesterday == pytest.approx(0)


def test_a_year_of_a_large_plant_stays_below_100_kb() -> None:
    # Subentry IDs are ULIDs of 26 characters.
    surfaces = tuple(f"01JGSURFACE{n:015d}" for n in range(8))
    facades = tuple(f"01JGFACADE{n:016d}" for n in range(8))
    card = Scorecard(surfaces, facades)
    start = datetime(2026, 1, 1, tzinfo=UTC)
    for n in range(KEEP + 20):
        when = start + timedelta(days=n)
        today = when.date().isoformat()
        tomorrow = (when + timedelta(days=1)).date().isoformat()
        card.predict(
            tomorrow,
            Prediction(
                dict.fromkeys(surfaces, 123456.7), dict.fromkeys(facades, 876.5)
            ),
            today,
        )
        for quarter in range(96):
            now = when + timedelta(minutes=15 * quarter)
            card.observe(
                now,
                today,
                24 <= quarter < 72,
                dict.fromkeys(surfaces, 9999.0),
                dict.fromkeys(facades, 999.0),
                False,
                350,
            )
    assert len(card.days) == KEEP
    assert sum(d.left_out is None for d in card.days.values()) == KEEP
    # Home Assistant writes its storage with an indent of two.
    size = len(json.dumps({"data": {"score": card.as_dict()}}, indent=2))
    assert size < 100_000
