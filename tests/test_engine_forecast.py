"""The forecast calculates every panel the way the measurement expects it."""

from __future__ import annotations

from datetime import datetime, timedelta
from math import radians, sin

import pytest

from custom_components.solar_twin.engine.clearsky import clear_sky_dni
from custom_components.solar_twin.engine.forecast import forecast
from custom_components.solar_twin.engine.light import light_from_horizontal
from custom_components.solar_twin.engine.plant import Plant
from custom_components.solar_twin.sources import Interval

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


def test_measurement_is_unchanged() -> None:
    """``expected_powers`` is what ``evaluate`` reports, without learning."""
    plant = Plant((ROOF, NORTH, WALL))
    where = sun(NOON)
    state = plant.evaluate(where, panel_readings(where, 700, 90, {}), "day-0")
    expected = plant.expected_powers(where, state.light, AMBIENT)
    assert expected == {p: s.expected_power for p, s in state.panels.items()}
