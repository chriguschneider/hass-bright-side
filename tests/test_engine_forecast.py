"""The forecast calculates every panel the way the measurement expects it."""

from __future__ import annotations

from datetime import datetime, timedelta
from math import radians, sin

import pytest

from custom_components.bright_side.engine.clearsky import clear_sky_dni, clear_sky_ghi
from custom_components.bright_side.engine.forecast import (
    Step,
    energy,
    forecast,
    hourly,
    split,
)
from custom_components.bright_side.engine.light import light_from_horizontal
from custom_components.bright_side.engine.plant import Plant
from custom_components.bright_side.sources import Interval

from .synthetic import AMBIENT, LATITUDE, LONGITUDE, MORNING, NIGHT, NOON, sun
from .test_engine_plant import (
    FLAT_ROOF,
    NORTH,
    PANELS,
    ROOF,
    THREE,
    WALL,
    panel_readings,
    readings,
    sunny_day,
)

QUARTER = timedelta(minutes=15)


def interval(middle: datetime, dni: float, dhi: float) -> Interval:
    """A quarter hour of an invented sky, as a source would deliver it."""
    where = sun(middle)
    ghi = dni * max(sin(radians(where.elevation)), 0.0) + dhi
    return Interval(middle - QUARTER / 2, middle + QUARTER / 2, ghi, dhi)


def day(dni: float, dhi: float) -> list[Interval]:
    """Every quarter hour of the invented day; darkness at night.

    Centred on the full quarters, the times ``sunny_day`` learned at.
    """
    out = []
    for n in range(96):
        middle = NIGHT + QUARTER * n
        lit = sun(middle).elevation > 0
        out.append(interval(middle, dni if lit else 0, dhi if lit else 0))
    return out


def run(plant: Plant, intervals: list[Interval]):
    return forecast(plant, intervals, LATITUDE, LONGITUDE, AMBIENT)


@pytest.mark.parametrize("when", [MORNING, NOON])
def test_forecast_equals_the_expected_power_of_the_measurement(when) -> None:
    plant = Plant((ROOF, NORTH, WALL))
    where = sun(when)
    state = plant.evaluate(where, panel_readings(where, 700, 90, {}), "day-0")
    [step] = run(plant, [interval(when, state.light.dni, state.light.dhi)])
    for p, panel in state.panels.items():
        assert step.panels[p] == pytest.approx(panel.expected_power, rel=1e-9)
    for s, surface in state.surfaces.items():
        assert step.surfaces[s] == pytest.approx(surface.expected_power, rel=1e-9)
    assert step.total == pytest.approx(sum(step.surfaces.values()))
    assert step.energy == pytest.approx(step.total / 4)


def test_learned_shade_at_noon_lowers_noon_only() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    for number in range(4):
        sunny_day(plant, number, {"p0": 0.25})
    learned = {p: plant.shading[p].as_dict() for p in plant.shading}

    steps = run(plant, day(700, 90))
    # The forecast reads the shading maps, it does not change them.
    assert {p: plant.shading[p].as_dict() for p in plant.shading} == learned
    noon = next(s for s in steps if s.start + QUARTER / 2 == NOON)
    assert noon.panels["p0"] < 0.5 * noon.panels["p1"]
    lit = [s for s in steps if s.panels["p1"] > 50]
    for step in lit:
        azimuth = sun(step.start + QUARTER / 2).azimuth
        if not 150 < azimuth < 210:
            assert step.panels["p0"] == pytest.approx(step.panels["p1"], rel=0.02)
    assert all(s.panels["p1"] == s.panels["p7"] for s in steps)
    assert noon.surfaces["south"] == pytest.approx(
        sum(noon.panels[p] for p in PANELS)
    )


def test_surface_without_panel_readings_is_one_panel() -> None:
    plant = Plant((*THREE, FLAT_ROOF))
    where = sun(MORNING)
    state = plant.evaluate(where, readings(THREE, where, 700, 90), "day-0")
    [step] = run(plant, [interval(MORNING, 700, 90)])
    assert set(step.panels) == {"south", "north", "wall", "flat"}
    assert step.surfaces == step.panels
    assert step.panels["flat"] > 0
    assert step.panels["flat"] == pytest.approx(
        state.panels["flat"].expected_power, rel=1e-3
    )


def test_night_is_exactly_zero() -> None:
    plant = Plant((ROOF, NORTH, WALL, FLAT_ROOF))
    # Even a source that reports light in the dark does not make power.
    [step] = run(plant, [Interval(NIGHT, NIGHT + QUARTER, 50.0, 50.0)])
    assert step.total == 0
    assert set(step.panels.values()) == {0.0}
    steps = run(plant, day(700, 90))
    assert steps[0].total == 0
    assert max(s.total for s in steps) > 0


def test_sun_is_taken_in_the_middle_of_the_interval() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    start = MORNING - timedelta(hours=3)
    rows = [Interval(start, start + timedelta(hours=1), 400.0, 100.0)]
    [step] = run(plant, rows)

    def at(moment: datetime) -> float:
        where = sun(moment)
        light = light_from_horizontal(where, 400.0, 100.0)
        return sum(plant.expected_powers(where, light, AMBIENT).values())

    assert step.total == pytest.approx(at(start + timedelta(minutes=30)))
    assert step.total != pytest.approx(at(start), rel=0.01)
    assert step.total != pytest.approx(at(start + timedelta(hours=1)), rel=0.01)


def test_beam_is_split_from_the_horizontal_values() -> None:
    where = sun(NOON)
    light = light_from_horizontal(where, *interval(NOON, 700, 90)[2:])
    assert light.dni == pytest.approx(700)
    assert light.dhi == pytest.approx(90)
    # Diffuse above global and negative values are noise, not light.
    assert light_from_horizontal(where, 100, 150).dni == 0
    assert light_from_horizontal(where, 100, 150).dhi == 100
    assert light_from_horizontal(where, -5, -5).ghi == 0
    # Near the horizon the beam stays below what a clear sky delivers.
    low = sun(NIGHT + timedelta(hours=4))
    assert 0 < low.elevation < 5
    assert light_from_horizontal(low, 200, 0).dni <= 1.02 * clear_sky_dni(low)


def test_energy_counts_the_overlap_of_a_step() -> None:
    steps = [
        Step(NOON, NOON + QUARTER, {"a": 400.0, "b": 200.0}, {"s": 600.0}),
        Step(NOON + QUARTER, NOON + 2 * QUARTER, {"a": 800.0, "b": 0.0}, {"s": 800.0}),
    ]
    # Half of the first step and the whole second one.
    result = energy(steps, NOON + QUARTER / 2, NOON + 2 * QUARTER, LATITUDE, LONGITUDE)
    assert result.panels == {"a": pytest.approx(250), "b": pytest.approx(25)}
    assert result.surfaces == {"s": pytest.approx(275)}
    assert result.total == pytest.approx(275)
    assert energy(steps, NIGHT, NIGHT + QUARTER, LATITUDE, LONGITUDE) is None


def test_a_gap_counts_as_zero_only_in_the_dark() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    steps = run(plant, day(700, 90))
    whole = energy(steps, NIGHT, NIGHT + timedelta(days=1), LATITUDE, LONGITUDE)
    assert whole.total == pytest.approx(sum(s.energy for s in steps))

    dark = [s for s in steps if s.start >= NIGHT + timedelta(hours=1)]
    assert sun(NIGHT + timedelta(hours=1)).elevation < 0
    at_night = energy(dark, NIGHT, NIGHT + timedelta(days=1), LATITUDE, LONGITUDE)
    assert at_night.total == pytest.approx(whole.total)

    lit = [s for s in steps if s.start + QUARTER / 2 != NOON]
    assert energy(lit, NIGHT, NIGHT + timedelta(days=1), LATITUDE, LONGITUDE) is None
    short = [s for s in steps if s.end <= NOON]
    assert energy(short, NIGHT, NIGHT + timedelta(days=1), LATITUDE, LONGITUDE) is None


def test_hourly_sums_the_quarters_of_an_hour() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    steps = run(plant, day(700, 90))
    hours = hourly(steps)
    # The invented day is centred on the full quarters, so its first step
    # starts 7.5 minutes before midnight.
    assert all(h.minute == 0 for h in hours)
    assert sum(hours.values()) == pytest.approx(sum(s.energy for s in steps))
    noon = sum(s.energy for s in steps if s.start.hour == 12)
    assert hours[NOON] == pytest.approx(noon)


def test_measurement_is_unchanged() -> None:
    """``expected_powers`` is what ``evaluate`` reports, without learning."""
    plant = Plant((ROOF, NORTH, WALL))
    where = sun(NOON)
    state = plant.evaluate(where, panel_readings(where, 700, 90, {}), "day-0")
    expected = plant.expected_powers(where, state.light, AMBIENT)
    assert expected == {p: s.expected_power for p, s in state.panels.items()}


def test_split_keeps_the_mean_of_an_hour() -> None:
    hour = Interval(MORNING, MORNING + timedelta(hours=1), 400.0, 150.0)
    quarters = split([hour], LATITUDE, LONGITUDE)

    assert [q[0] for q in quarters] == [MORNING + QUARTER * n for n in range(4)]
    assert [q[1] for q in quarters] == [MORNING + QUARTER * n for n in range(1, 5)]
    assert sum(q[2] for q in quarters) / 4 == pytest.approx(400)
    assert sum(q[3] for q in quarters) / 4 == pytest.approx(150)
    # The morning sun climbs, and the quarters with it.
    assert [q[2] for q in quarters] == sorted(q[2] for q in quarters)
    assert quarters[0][2] < 400 < quarters[3][2]


def test_split_follows_the_clear_sky() -> None:
    hour = Interval(MORNING, MORNING + timedelta(hours=1), 400.0, 150.0)
    quarters = split([hour], LATITUDE, LONGITUDE)
    clear = [clear_sky_ghi(sun(q[0] + QUARTER / 2)) for q in quarters]
    for (_, _, ghi, dhi), weight in zip(quarters, clear, strict=True):
        assert ghi / 400 == pytest.approx(4 * weight / sum(clear))
        assert dhi / 150 == pytest.approx(4 * weight / sum(clear))


def test_split_at_sunrise_keeps_the_light_after_it() -> None:
    # Sunrise in the middle: the dark quarters get nothing, the mean is kept.
    start = NIGHT + timedelta(hours=3, minutes=30)
    quarters = split(
        [Interval(start, start + timedelta(hours=1), 20.0, 15.0)], LATITUDE, LONGITUDE
    )
    assert [q[2] for q in quarters[:2]] == [0, 0]
    assert quarters[3][2] > quarters[2][2] > 0
    assert sum(q[2] for q in quarters) / 4 == pytest.approx(20)
    assert sum(q[3] for q in quarters) / 4 == pytest.approx(15)


def test_split_leaves_a_dark_hour_flat() -> None:
    hour = Interval(NIGHT, NIGHT + timedelta(hours=1), 2.0, 1.0)
    quarters = split([hour], LATITUDE, LONGITUDE)
    assert [(q[2], q[3]) for q in quarters] == [(2.0, 1.0)] * 4


def test_split_passes_quarters_through() -> None:
    quarters = day(700, 90)
    assert split(quarters, LATITUDE, LONGITUDE) == quarters
