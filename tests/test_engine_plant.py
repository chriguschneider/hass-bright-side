"""The twin finds an invented light again, and knows when it cannot."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest

from custom_components.bright_side.engine.clearsky import max_dni
from custom_components.bright_side.engine.geometry import (
    ALBEDO,
    cos_incidence,
    expected_diffuse_weight,
    facing,
    sky_view,
)
from custom_components.bright_side.engine.horizon import parse_horizon
from custom_components.bright_side.engine.light import coefficients, make_light
from custom_components.bright_side.engine.plant import (
    Facade,
    Plant,
    Readings,
    Reason,
    Surface,
    _to_power,
)
from custom_components.bright_side.engine.shading import KEEP_DAYS, ShadingMap
from custom_components.bright_side.engine.sun import Sun

from .synthetic import AMBIENT, MORNING, NIGHT, NOON, power, powers, sun

SOUTH = Surface(id="south", azimuth=180, tilt=35, peak_power=4000)
NORTH = Surface(id="north", azimuth=0, tilt=35, peak_power=2000)
WALL = Surface(id="wall", azimuth=180, tilt=90, peak_power=1000)
EAST = Surface(id="east", azimuth=90, tilt=30, peak_power=3000)
WEST = Surface(id="west", azimuth=270, tilt=30, peak_power=3000)
THREE = (SOUTH, NORTH, WALL)
DAY = "2026-06-21"


def readings(surfaces, where, dni, dhi, **kwargs) -> Readings:
    return Readings(
        surfaces=powers(surfaces, where, dni, dhi), ambient=AMBIENT, **kwargs
    )


@pytest.mark.parametrize("surfaces", [THREE, (SOUTH, NORTH), (EAST, WEST)])
@pytest.mark.parametrize(("dni", "dhi"), [(700, 90), (150, 250), (0, 180)])
def test_light_is_found_again(surfaces, dni: float, dhi: float) -> None:
    where = sun(MORNING)
    state = Plant(surfaces).evaluate(where, readings(surfaces, where, dni, dhi), DAY)
    assert state.reason is Reason.OK
    assert state.light.dni == pytest.approx(dni, abs=0.5)
    assert state.light.dhi == pytest.approx(dhi, abs=0.5)
    assert state.light.ghi == pytest.approx(
        state.light.direct_horizontal + state.light.dhi
    )


@pytest.mark.parametrize(
    ("elevation", "dni"), [(5.5, 372), (9.5, 523), (9.5, 740), (13, 653), (17, 763)]
)
def test_a_low_clear_sun_is_not_taken_for_sky(elevation: float, dni: float) -> None:
    """Direct light as stations measure it under a clear winter sky (#76)."""
    where = Sun(200, elevation)
    dhi = 45
    state = Plant(THREE).evaluate(where, readings(THREE, where, dni, dhi), "d")
    assert state.light.dni == pytest.approx(dni, rel=0.001)
    assert state.light.dhi == pytest.approx(dhi, rel=0.001)


def test_very_low_sun_does_not_override_the_horizon() -> None:
    """The skyline runs through the lowest bin: one value for both sides of it."""
    skyline = parse_horizon("90 4.5\n270 4.5")
    south = replace(SOUTH, horizon=skyline)
    surfaces = (south, NORTH, WALL)
    plant = Plant(surfaces)
    above = Sun(135, 5.5)
    for number in range(19, 22):
        for _ in range(3):
            state = plant.evaluate(
                above, readings(surfaces, above, 372, 30), f"2026-12-{number}"
            )
    assert state.light.dni > 300
    assert plant.shading["south"].known_bins == 0
    behind = plant.evaluate(
        Sun(135, 3.5), Readings(surfaces={"wall": 20.0, "north": 20.0}), "2026-12-22"
    )
    assert behind.panels["south"].shading == 1


def test_no_clear_sky_index_near_the_horizon() -> None:
    assert make_light(Sun(180, 4.9), 100, 20).clear_sky_index is None
    assert make_light(Sun(180, 5), 100, 20).clear_sky_index is not None


def test_the_beam_still_has_a_limit() -> None:
    """More beam than the clearest air lets through is an error of the input."""
    where = Sun(180, 60)
    state = Plant(THREE).evaluate(where, readings(THREE, where, 1300, 80), "d")
    assert state.light.dni == pytest.approx(max_dni(where))


def test_model_error_needs_a_third_surface() -> None:
    where = sun(NOON)
    exact = Plant((SOUTH, NORTH)).evaluate(
        where, readings((SOUTH, NORTH), where, 700, 90), DAY
    )
    assert exact.model_error is None
    values = dict(powers(THREE, where, 700, 90))
    values["wall"] *= 0.6
    off = Plant(THREE).evaluate(where, Readings(surfaces=values), DAY)
    assert off.model_error > 0.05


def test_east_west_roof_at_noon_cannot_split() -> None:
    """Both halves see the sun under the same angle: say so, do not guess."""
    where = Sun(azimuth=180, elevation=60)
    state = Plant((EAST, WEST)).evaluate(
        where, readings((EAST, WEST), where, 700, 90), DAY
    )
    assert state.reason is Reason.GEOMETRY
    assert state.light is None


def test_horizon_blocks_the_beam_only() -> None:
    behind = Surface(
        id="south",
        azimuth=180,
        tilt=35,
        peak_power=4000,
        horizon=parse_horizon("0 0\n60 70\n120 70\n180 0"),
    )
    where = sun(MORNING)
    surfaces = (behind, NORTH, WALL)
    state = Plant(surfaces).evaluate(where, readings(surfaces, where, 600, 100), DAY)
    assert state.light.dni == pytest.approx(600, abs=0.5)
    assert state.light.dhi == pytest.approx(100, abs=0.5)


def test_night_needs_no_measurement() -> None:
    state = Plant(THREE, [Facade(id="f", azimuth=180)]).evaluate(
        sun(NIGHT), Readings(), DAY
    )
    assert state.valid
    assert state.light.dni == state.light.dhi == 0
    assert state.facades == {"f": 0}


def test_reasons() -> None:
    where = sun(NOON)
    good = readings(THREE, where, 700, 90)
    plant = Plant(THREE)
    assert plant.evaluate(where, Readings(), DAY).reason is Reason.NO_DATA
    only_south = Readings(surfaces={"south": 1000})
    assert plant.evaluate(where, only_south, DAY).reason is Reason.NO_DATA
    assert Plant([SOUTH]).evaluate(where, good, DAY).reason is Reason.ONE_ORIENTATION
    dead = Readings(surfaces={"south": 1.0, "north": 0.0, "wall": 0.0})
    assert plant.evaluate(where, dead, DAY).reason is Reason.BLACKOUT
    throttled = readings(THREE, where, 700, 90, curtailed=True)
    state = plant.evaluate(where, throttled, DAY)
    assert state.reason is Reason.CURTAILED
    assert state.facades == {}
    # Losing one of three surfaces still leaves two orientations.
    partial = Readings(surfaces={**good.surfaces, "wall": None}, ambient=AMBIENT)
    assert plant.evaluate(where, partial, DAY).valid


def test_facade_gets_the_beam_only() -> None:
    where = sun(NOON)
    plant = Plant(THREE, [Facade(id="s", azimuth=180), Facade(id="n", azimuth=0)])
    state = plant.evaluate(where, readings(THREE, where, 700, 200), DAY)
    assert state.facades["n"] == 0
    assert 300 < state.facades["s"] < 400


def test_unused_surface_is_calculated_but_not_trusted() -> None:
    shaded = Surface(
        id="shaded", azimuth=180, tilt=5, peak_power=1000, used_for_light=False
    )
    where = sun(NOON)
    values = dict(powers((*THREE, shaded), where, 700, 90))
    values["shaded"] *= 0.3
    state = Plant((*THREE, shaded)).evaluate(
        where, Readings(surfaces=values, ambient=AMBIENT), DAY
    )
    assert state.light.dni == pytest.approx(700, abs=0.5)
    assert state.surfaces["shaded"].performance == pytest.approx(0.3, abs=0.05)
    assert state.surfaces["south"].performance == pytest.approx(1, abs=0.01)
    assert state.surfaces["south"].expected_power == pytest.approx(
        values["south"], rel=0.02
    )


# --- single panels ---------------------------------------------------------

PANELS = tuple(f"p{n}" for n in range(8))
ROOF = Surface(id="south", azimuth=180, tilt=35, peak_power=3200, panels=PANELS)


def panel_readings(where, dni, dhi, shaded: dict[str, float]) -> Readings:
    return Readings(
        surfaces=powers((NORTH, WALL), where, dni, dhi),
        panels={
            p: power(ROOF, where, dni, dhi, shaded.get(p, 1.0), peak=400)
            for p in PANELS
        },
        ambient=AMBIENT,
    )


def test_shaded_panels_do_not_darken_the_light() -> None:
    where = sun(NOON)
    plant = Plant((ROOF, NORTH, WALL))
    state = plant.evaluate(
        where, panel_readings(where, 700, 90, {"p0": 0.0, "p1": 0.2}), DAY
    )
    assert state.light.dni == pytest.approx(700, abs=0.5)


def sunny_day(plant: Plant, number: int, shaded_at_noon: dict[str, float]):
    """Run a day through the plant; the tree stands in the south."""
    start = MORNING + timedelta(days=number, hours=-3)
    for step in range(25):
        where = sun(start + timedelta(minutes=30 * step))
        shaded = shaded_at_noon if 160 < where.azimuth < 200 else {}
        plant.evaluate(where, panel_readings(where, 700, 90, shaded), f"day-{number}")


def test_shading_of_one_panel_is_learned() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    where = sun(NOON)
    bright = panel_readings(where, 700, 90, {"p0": 0.25})

    before = plant.evaluate(where, bright, "day-0")
    assert before.panels["p0"].shading == 0
    assert not before.panels["p0"].learned
    assert before.panels["p0"].performance < 0.6

    for number in range(4):
        sunny_day(plant, number, {"p0": 0.25})
    after = plant.evaluate(where, bright, "day-4")
    assert after.panels["p0"].learned
    assert after.panels["p0"].shading == pytest.approx(0.75, abs=0.05)
    assert after.panels["p0"].performance == pytest.approx(1, abs=0.05)
    assert after.panels["p1"].shading == pytest.approx(0, abs=0.03)
    # In the morning nothing stands in front of it.
    early = sun(MORNING)
    morning = plant.evaluate(early, panel_readings(early, 700, 90, {}), "day-4")
    assert morning.panels["p0"].shading == pytest.approx(0, abs=0.05)


def test_a_dead_panel_is_not_mistaken_for_shade() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    for number in range(3):
        sunny_day(plant, number, {})
    where = sun(NOON)
    broken = panel_readings(where, 700, 90, {})
    broken = Readings(
        surfaces=broken.surfaces,
        panels={**broken.panels, "p3": 0.0},
        ambient=AMBIENT,
    )
    for number in range(3, 15):
        state = plant.evaluate(where, broken, f"day-{number}")
    assert state.panels["p3"].performance == 0
    assert state.panels["p3"].shading == pytest.approx(0, abs=0.05)


def test_missing_panel_changes_nothing_for_the_others() -> None:
    where = sun(NOON)
    values = panel_readings(where, 700, 90, {})
    values = Readings(
        surfaces=values.surfaces, panels={**values.panels, "p2": None}, ambient=AMBIENT
    )
    state = Plant((ROOF, NORTH, WALL)).evaluate(where, values, DAY)
    assert state.light.dni == pytest.approx(700, abs=0.5)
    assert state.panels["p2"].performance is None
    assert state.surfaces["south"].performance == pytest.approx(1, abs=0.01)


def test_surface_sensor_steps_in_when_all_panels_are_silent() -> None:
    where = sun(NOON)
    state = Plant((ROOF, NORTH, WALL)).evaluate(
        where, readings((ROOF, NORTH, WALL), where, 700, 90), DAY
    )
    assert state.light.dni == pytest.approx(700, abs=0.5)


def test_shading_map_needs_two_days_and_forgets_old_ones() -> None:
    shading = ShadingMap()
    where = Sun(180, 40)
    for _ in range(50):
        shading.learn(where, "a", 0.4)
    assert shading.transmission(where) is None
    shading.learn(where, "b", 0.4)
    assert shading.transmission(where) == pytest.approx(0.4)
    assert shading.transmission(Sun(90, 40)) is None
    # The tree is cut: the median follows within the days it remembers.
    for number in range(KEEP_DAYS):
        shading.learn(where, f"later-{number}", 1.0)
    assert shading.transmission(where) == 1.0


def test_accepted_shade_counts_at_once() -> None:
    shading = ShadingMap()
    where = Sun(180, 40)
    assert not shading.accept(where, "a")
    # Free for days, then somebody puts up an awning.
    for day in ("a", "b", "c", "d"):
        shading.learn(where, day, 1.0)
    shading.learn(where, "e", 0.4)
    assert shading.transmission(where) == 1.0
    assert not shading.accept(where, "f")
    assert not shading.accept(Sun(90, 40), "e")
    assert shading.accept(where, "e")
    assert shading.transmission(where) == pytest.approx(0.4)
    assert shading.blocked() == {"18/6": pytest.approx(0.6)}
    # The same store as before, and a day with a cloud does not undo it.
    restored = ShadingMap.from_dict(json.loads(json.dumps(shading.as_dict())))
    restored.learn(where, "f", 0.1)
    assert restored.transmission(where) == pytest.approx(0.4)
    # It is a start, not a rule: the days that follow outvote it.
    for number in range(5):
        restored.learn(where, f"later-{number}", 1.0)
    assert restored.transmission(where) == 1.0


def test_plant_accepts_and_forgets_the_shade_of_one_panel() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    where = sun(NOON)
    values = panel_readings(where, 700, 90, {"p0": 0.25, "p1": 0.25})
    plant.evaluate(where, values, DAY)
    assert plant.accept_shade("p0", where, DAY)
    state = plant.evaluate(where, values, DAY)
    assert state.panels["p0"].learned
    assert state.panels["p0"].shading == pytest.approx(0.75, abs=0.05)
    assert state.panels["p0"].performance == pytest.approx(1, abs=0.05)
    assert not state.panels["p1"].learned
    plant.forget_shade("p0")
    assert plant.shading["p0"].blocked() == {}


def test_shading_map_survives_storage() -> None:
    shading = ShadingMap()
    for day in ("a", "b", "c"):
        shading.learn(Sun(180, 40), day, 0.6)
    restored = ShadingMap.from_dict(json.loads(json.dumps(shading.as_dict())))
    assert restored.known_bins == 1
    assert restored.transmission(Sun(181, 41)) == pytest.approx(0.6)


def learned(positions: int, share: float) -> ShadingMap:
    """A map that knows this many sun positions, ten azimuths per elevation."""
    shading = ShadingMap()
    for number in range(positions):
        row, column = divmod(number, 10)
        where = Sun(100 + 10 * column, 20 + 10 * row)
        for day in ("a", "b"):
            shading.learn(where, day, share)
    assert shading.known_bins == positions
    return shading


def test_weak_panel_is_told_apart_from_a_shaded_one() -> None:
    weak = learned(30, 0.9)
    assert weak.gain == pytest.approx(0.9)
    assert weak.transmission(Sun(150, 40)) == pytest.approx(1)
    assert learned(29, 0.9).gain == 1


def test_the_gain_follows_everything_that_is_learned() -> None:
    """It is kept between two changes, and only then."""
    shading = learned(30, 0.9)
    assert shading.gain == pytest.approx(0.9)
    for day in ("c", "d", "e", "f"):
        for number in range(30):
            row, column = divmod(number, 10)
            shading.learn(Sun(100 + 10 * column, 20 + 10 * row), day, 0.8)
    assert shading.gain == pytest.approx(0.8)

    shading = learned(29, 0.9)
    shading.learn(Sun(300, 10), "b", 0.9)
    assert shading.gain == 1
    # The position number 30 counts after one day, because somebody says so.
    assert shading.accept(Sun(300, 10), "b")
    assert shading.gain == pytest.approx(0.9)


def test_a_few_shaded_positions_do_not_make_a_panel_weak() -> None:
    shading = learned(29, 0.3)
    assert shading.gain == 1
    assert shading.transmission(Sun(150, 40)) == pytest.approx(0.3)


def test_shaded_mornings_do_not_lower_the_rest_of_the_day() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    for number in range(3):
        start = MORNING + timedelta(days=number, hours=-3)
        for step in range(9):
            where = sun(start + timedelta(minutes=15 * step))
            values = panel_readings(where, 700, 90, {"p0": 0.3})
            plant.evaluate(where, values, f"day-{number}")
    assert 5 <= plant.shading["p0"].known_bins < 30

    # Noon: the map of p0 has never seen the sun there.
    where = sun(NOON)
    assert plant.shading["p0"].transmission(where) is None
    state = plant.evaluate(where, panel_readings(where, 700, 90, {}), "day-3")
    assert state.panels["p0"].expected_power == pytest.approx(
        state.panels["p1"].expected_power
    )


# --- a surface without panel readings is one panel -------------------------

FLAT_ROOF = Surface(
    id="flat", azimuth=180, tilt=10, peak_power=1000, used_for_light=False
)


def flat_roof_readings(where, transmission: float) -> Readings:
    values = dict(powers(THREE, where, 700, 90))
    values["flat"] = power(FLAT_ROOF, where, 700, 90, transmission)
    return Readings(surfaces=values, ambient=AMBIENT)


def test_surface_without_panels_learns_its_shading() -> None:
    plant = Plant((*THREE, FLAT_ROOF))
    where = sun(NOON)
    before = plant.evaluate(where, flat_roof_readings(where, 0.25), "day-0")
    assert before.panels["flat"].shading == 0
    assert not before.panels["flat"].learned
    assert before.surfaces["flat"].performance < 0.6

    for number in range(4):
        start = MORNING + timedelta(days=number, hours=-3)
        for step in range(25):
            moment = sun(start + timedelta(minutes=30 * step))
            share = 0.25 if 160 < moment.azimuth < 200 else 1.0
            plant.evaluate(moment, flat_roof_readings(moment, share), f"day-{number}")
    after = plant.evaluate(where, flat_roof_readings(where, 0.25), "day-4")
    assert after.panels["flat"].learned
    assert after.panels["flat"].shading == pytest.approx(0.75, abs=0.05)
    assert after.surfaces["flat"].performance == pytest.approx(1, abs=0.05)
    assert after.surfaces["flat"].expected_power == pytest.approx(
        after.panels["flat"].expected_power
    )
    # The learned shade does not touch the light (ADR-0004).
    assert after.light.dni == pytest.approx(700, abs=0.5)
    assert set(plant.shading) == {"south", "north", "wall", "flat"}


# --- a darker sky opposite the sun -----------------------------------------

WINTER_NOON = datetime(2026, 12, 21, 12, 0, tzinfo=UTC)


def test_sky_is_darker_behind_a_plane() -> None:
    where = sun(WINTER_NOON)
    state = Plant(THREE).evaluate(where, readings(THREE, where, 400, 200), DAY)
    # The solver stays isotropic and finds the invented light again (ADR-0003).
    assert state.light.dni == pytest.approx(400, abs=0.5)
    assert state.light.dhi == pytest.approx(200, abs=0.5)

    dni, dhi = state.light.dni, state.light.dhi
    assert facing(where, NORTH.azimuth, NORTH.tilt) < -0.1
    assert cos_incidence(where, NORTH.azimuth, NORTH.tilt) == 0
    beam, _ = coefficients(where, 0.0, NORTH.tilt)
    sky = sky_view(NORTH.tilt) * (1 - dni / 1361)
    diffuse = sky + ALBEDO * (1 - sky_view(NORTH.tilt))
    expected = _to_power(
        beam * dni + diffuse * dhi, NORTH.peak_power, NORTH.efficiency, AMBIENT
    )
    north = state.surfaces["north"]
    assert north.expected_power == pytest.approx(expected, rel=1e-12)
    assert north.expected_power == state.panels["north"].expected_power
    # The invented readings come from an even sky, so north beats the rule.
    assert north.performance > 1.05


@pytest.mark.parametrize("when", [WINTER_NOON, MORNING, NOON])
def test_plane_facing_the_sun_is_unchanged(when: datetime) -> None:
    where = sun(when)
    state = Plant(THREE).evaluate(where, readings(THREE, where, 400, 120), DAY)
    dni, dhi = state.light.dni, state.light.dhi
    for surface in THREE:
        if facing(where, surface.azimuth, surface.tilt) < 0:
            continue
        assert state.surfaces[surface.id].expected_power == power(
            surface, where, dni, dhi
        )


def test_no_jump_when_the_sun_crosses_the_plane() -> None:
    # A south wall; the sun passes behind it at azimuth 270.
    suns = [Sun(azimuth=260 + step / 100, elevation=10) for step in range(2001)]
    weights = [expected_diffuse_weight(s, 180, 90, 800) for s in suns]
    steps = [a - b for a, b in zip(weights, weights[1:], strict=False)]
    assert max(steps) < 1e-3
    assert min(steps) >= 0
    assert weights[0] == sky_view(90) + ALBEDO * (1 - sky_view(90))
    assert weights[-1] == pytest.approx(
        sky_view(90) * (1 - 800 / 1361) + ALBEDO * (1 - sky_view(90))
    )


def test_bright_beam_darkens_no_more_than_the_whole_sky() -> None:
    behind = Sun(azimuth=0, elevation=10)
    assert expected_diffuse_weight(behind, 180, 90, 2000) == pytest.approx(
        ALBEDO * (1 - sky_view(90))
    )
