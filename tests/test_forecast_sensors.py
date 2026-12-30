"""Forecast energy per surface and plant, and the Energy dashboard (no network)."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from itertools import pairwise
from math import radians, sin
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.solar_twin.const import (
    CONF_FORECAST_SOURCE,
    SOURCE_OPEN_METEO,
)
from custom_components.solar_twin.energy import async_get_solar_forecast
from custom_components.solar_twin.engine.forecast import Step, power_curve
from custom_components.solar_twin.sources import Interval

from .conftest import shine
from .synthetic import LATITUDE, LONGITUDE, NIGHT, NOON, sun

FETCH = "custom_components.solar_twin.sources.open_meteo.async_fetch"
QUARTER = timedelta(minutes=15)
# The observatory's own zone: local midnight is 23:00 UTC in June.
TIME_ZONE = "Europe/London"
PLANT = "sensor.solar_twin_forecast_energy_{}"
SURFACES = ("roof", "back_roof", "wall")
SURFACE_IDS = ("roof", "back", "wall")
DAYS = ("today", "remaining_today", "tomorrow")


def sky(start: datetime, days: int, dni: float = 700, dhi: float = 90):
    """Quarter hours of an invented clear sky, from ``start`` on."""
    out = []
    for n in range(days * 96):
        begin = start + QUARTER * n
        elevation = sun(begin + QUARTER / 2).elevation
        lit = elevation > 0
        ghi = dni * sin(radians(elevation)) + dhi if lit else 0.0
        out.append(Interval(begin, begin + QUARTER, ghi, dhi if lit else 0.0))
    return out


@pytest.fixture
def fetch() -> AsyncIterator[AsyncMock]:
    # Open-Meteo starts its forecast at midnight UTC (timezone=UTC, ADR-0006).
    with patch(FETCH, AsyncMock(return_value=sky(NIGHT, 4))) as mock:
        yield mock


async def set_up(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    when: datetime = NOON,
) -> None:
    await hass.config.async_set_time_zone(TIME_ZONE)
    hass.config_entries.async_update_entry(
        entry, options={**entry.options, CONF_FORECAST_SOURCE: SOURCE_OPEN_METEO}
    )
    freezer.move_to(when)
    shine(hass, when, 700, 90)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)


@pytest.fixture
async def forecast_plant(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> MockConfigEntry:
    await set_up(hass, config_entry, freezer)
    return config_entry


async def move(hass: HomeAssistant, freezer: FrozenDateTimeFactory, when) -> None:
    freezer.move_to(when)
    shine(hass, when, 700, 90)
    async_fire_time_changed(hass, when)
    await hass.async_block_till_done(wait_background_tasks=True)


def value(hass: HomeAssistant, entity_id: str) -> float | None:
    state = hass.states.get(entity_id).state
    return None if state == "unknown" else float(state)


def surface(name: str, day: str) -> str:
    return f"sensor.{name}_forecast_energy_{day}"


@pytest.mark.usefixtures("forecast_plant")
async def test_sum_of_the_surfaces_equals_the_plant(hass: HomeAssistant) -> None:
    for day in DAYS:
        plant = value(hass, PLANT.format(day))
        assert plant is not None
        assert plant > 0
        parts = [value(hass, surface(name, day)) for name in SURFACES]
        assert sum(parts) == pytest.approx(plant, abs=0.005)
    state = hass.states.get(PLANT.format("today"))
    assert state.attributes["unit_of_measurement"] == "kWh"
    assert state.attributes["device_class"] == "energy"
    assert state.attributes["attribution"] == "Weather data by Open-Meteo.com"
    # A clear midsummer day: the remaining afternoon is less than the day.
    assert value(hass, PLANT.format("remaining_today")) < value(
        hass, PLANT.format("today")
    )


@pytest.mark.usefixtures("forecast_plant")
async def test_panels_are_an_attribute_of_the_surface(hass: HomeAssistant) -> None:
    registry = er.async_get(hass)
    forecast = [
        e.entity_id
        for e in registry.entities.values()
        if e.unique_id.split("_", 1)[-1].startswith("forecast_energy")
    ]
    # Three days for the plant and each of the three surfaces, none per panel.
    assert len(forecast) == 12
    assert not [e for e in forecast if "panel" in e]

    for day in DAYS:
        state = hass.states.get(surface("roof", day))
        panels = state.attributes["panels"]
        assert set(panels) == {"1", "2", "3", "4"}
        assert sum(panels.values()) == pytest.approx(float(state.state), abs=0.005)
    # A surface with one sensor is one panel: nothing to break down.
    assert "panels" not in hass.states.get(surface("back_roof", "today")).attributes


async def test_remaining_falls_to_zero_by_the_evening(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    morning = NIGHT + timedelta(hours=2)  # 03:00 local, before sunrise
    await set_up(hass, config_entry, freezer, morning)
    today = value(hass, PLANT.format("today"))
    assert value(hass, PLANT.format("remaining_today")) == pytest.approx(today)

    await move(hass, freezer, NOON)
    remaining = value(hass, PLANT.format("remaining_today"))
    assert 0 < remaining < today

    evening = NIGHT + timedelta(hours=21)  # 22:00 local, after sunset
    assert sun(evening).elevation < 0
    await move(hass, freezer, evening)
    assert value(hass, PLANT.format("remaining_today")) == 0
    for name in SURFACES:
        assert value(hass, surface(name, "remaining_today")) == 0
    # The day itself does not change, it has only been used up.
    assert value(hass, PLANT.format("today")) == pytest.approx(today)


async def test_a_gap_in_daylight_is_unknown_not_zero(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    # A forecast that starts in the morning knows nothing of today's dawn.
    fetch.return_value = sky(NIGHT + timedelta(hours=8), 3)
    await set_up(hass, config_entry, freezer)
    assert value(hass, PLANT.format("today")) is None
    assert value(hass, surface("roof", "today")) is None
    assert hass.states.get(surface("roof", "today")).attributes["panels"] == {
        "1": None,
        "2": None,
        "3": None,
        "4": None,
    }
    assert value(hass, PLANT.format("remaining_today")) > 0
    assert value(hass, PLANT.format("tomorrow")) > 0


async def test_the_past_of_the_last_forecast_is_kept(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    await set_up(hass, config_entry, freezer)
    today = value(hass, PLANT.format("today"))
    forecast = config_entry.runtime_data.coordinator.forecast

    # The next forecast only starts now.
    fetch.return_value = sky(NIGHT + timedelta(hours=14), 3)
    await move(hass, freezer, forecast.next_refresh)
    assert fetch.await_count == 2
    assert forecast.intervals()[0].start == NIGHT
    assert value(hass, PLANT.format("today")) == pytest.approx(today)


async def test_the_next_hours_follow_the_measurement(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    # The source sees grey sky all day, the panels see the sun.
    fetch.return_value = sky(NIGHT, 4, dni=0, dhi=150)
    start = NOON - timedelta(minutes=20)
    await set_up(hass, config_entry, freezer, start)
    before = await async_get_solar_forecast(hass, config_entry.entry_id)
    remaining = value(hass, PLANT.format("remaining_today"))
    tomorrow = value(hass, PLANT.format("tomorrow"))

    for minutes in (5, 10, 15, 20):
        await move(hass, freezer, start + timedelta(minutes=minutes))
    after = await async_get_solar_forecast(hass, config_entry.entry_id)

    assert value(hass, PLANT.format("remaining_today")) > remaining
    next_hour = (NOON + timedelta(hours=1)).isoformat()
    assert after["wh_hours"][next_hour] > 1.5 * before["wh_hours"][next_hour]
    later = (NOON + timedelta(hours=7)).isoformat()
    assert after["wh_hours"][later] == pytest.approx(before["wh_hours"][later])
    # Tomorrow is the weather source's alone.
    assert value(hass, PLANT.format("tomorrow")) == pytest.approx(tomorrow)


def flat(start: datetime, end: datetime, step: timedelta, watts: float) -> list[Step]:
    out = []
    while start < end:
        out.append(Step(start, start + step, {}, {"roof": watts, "wall": watts / 2}))
        start += step
    return out


def test_power_curve_spreads_coarse_steps_over_quarters() -> None:
    hour = timedelta(hours=1)
    steps = flat(NOON, NOON + 2 * hour, hour, 800)
    curve = power_curve(steps, NOON, NOON + 2 * hour, LATITUDE, LONGITUDE)
    assert list(curve) == [NOON + QUARTER * n for n in range(8)]
    assert all(p == {"roof": 800, "wall": 400} for p in curve.values())


def test_power_curve_leaves_a_daylight_gap_out_and_the_night_at_zero() -> None:
    hour = timedelta(hours=1)
    # Steps around noon, with an hour missing; nothing at all in the night.
    steps = flat(NOON - 2 * hour, NOON, QUARTER, 800)
    steps += flat(NOON + hour, NOON + 2 * hour, QUARTER, 800)
    night = power_curve(steps, NIGHT, NIGHT + hour, LATITUDE, LONGITUDE)
    assert night == {NIGHT + QUARTER * n: {} for n in range(4)}

    curve = power_curve(steps, NOON - 2 * hour, NOON + 2 * hour, LATITUDE, LONGITUDE)
    assert len(curve) == 12
    assert NOON not in curve
    assert NOON - QUARTER in curve
    assert NOON + hour in curve
    # A half-covered quarter in daylight is a gap too.
    half = [Step(NOON, NOON + QUARTER / 2, {}, {"roof": 800})]
    assert power_curve(half, NOON, NOON + QUARTER, LATITUDE, LONGITUDE) == {}


@pytest.mark.usefixtures("forecast_plant")
async def test_today_and_tomorrow_carry_the_power_curve(hass: HomeAssistant) -> None:
    for day in ("today", "tomorrow"):
        watts = hass.states.get(PLANT.format(day)).attributes["watts"]
        keys = [datetime.fromisoformat(k) for k in watts]
        # A whole local day of quarter hours, with the local offset.
        assert len(keys) == 96
        assert all(k.utcoffset() == timedelta(hours=1) for k in keys)
        assert all(b - a == QUARTER for a, b in pairwise(keys))
        assert all(isinstance(v, int) for v in watts.values())
        # The mean power of the quarters adds up to the energy of the day.
        energy = sum(watts.values()) / 4 / 1000
        assert energy == pytest.approx(value(hass, PLANT.format(day)), abs=0.05)
        parts = [
            hass.states.get(surface(name, day)).attributes["watts"]
            for name in SURFACES
        ]
        noon = dt_util.as_local(NOON + timedelta(days=day == "tomorrow"))
        assert sum(p[noon.isoformat()] for p in parts) == pytest.approx(
            watts[noon.isoformat()], abs=2
        )
    remaining = hass.states.get(PLANT.format("remaining_today")).attributes
    assert "watts" not in remaining


@pytest.mark.parametrize(
    ("when", "quarters", "offsets"),
    [
        # The clocks go forward on 29 March 2026 and back on 25 October.
        (datetime(2026, 3, 29, 12, tzinfo=UTC), 92, {"+00:00", "+01:00"}),
        (datetime(2026, 10, 25, 12, tzinfo=UTC), 100, {"+01:00", "+00:00"}),
    ],
)
async def test_the_curve_keeps_its_offsets_when_the_clock_changes(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
    when: datetime,
    quarters: int,
    offsets: set[str],
) -> None:
    fetch.return_value = sky(when.replace(hour=0) - timedelta(days=1), 4)
    await set_up(hass, config_entry, freezer, when)
    watts = hass.states.get(PLANT.format("today")).attributes["watts"]
    assert len(watts) == quarters
    assert {k[-6:] for k in watts} == offsets
    keys = [datetime.fromisoformat(k) for k in watts]
    # Distinct moments, a quarter apart, also through the repeated hour.
    assert all(b - a == QUARTER for a, b in pairwise(keys))
    assert keys[0] == dt_util.start_of_local_day(dt_util.as_local(when).date())
    tomorrow = hass.states.get(PLANT.format("tomorrow")).attributes["watts"]
    assert len(tomorrow) == 96


def history(days: int, ratios: list[float]) -> dict:
    """Stored days of the scorecard: 10 kWh promised per surface, ``ratio`` got."""
    today = dt_util.as_local(NOON).date()
    rows = {}
    for n, ratio in zip(range(days, 0, -1), ratios, strict=False):
        measured = round(10000 * ratio)
        pairs = ",".join(f"10000/{measured}" for _ in SURFACE_IDS)
        rows[(today - timedelta(days=n)).isoformat()] = f"200;{pairs};0/0,0/0"
    return {
        "surfaces": list(SURFACE_IDS),
        "facades": ["south", "north"],
        "days": rows,
        "day": today.isoformat(),
    }


async def test_the_cautious_value_follows_the_spread_of_past_days(
    hass: HomeAssistant, forecast_plant: MockConfigEntry
) -> None:
    coordinator = forecast_plant.runtime_data.coordinator
    state = hass.states.get(PLANT.format("tomorrow"))
    # A fresh plant has no past days to judge by.
    assert state.attributes["cautious"] is None
    assert state.attributes["cautious_reached"] is None

    # Nine days are too few: the cut would be the worst of them.
    ratios = [1.1, 0.95, 0.6, 1.0, 0.9, 0.8, 1.05, 0.85, 0.7]
    coordinator.scorecard.restore(history(9, ratios))
    await coordinator.async_refresh()
    assert hass.states.get(PLANT.format("tomorrow")).attributes["cautious"] is None

    ratios += [0.75, 1.2, 0.98, 0.92, 0.5, 0.88, 0.97, 1.02, 0.93, 0.83, 0.65]
    coordinator.scorecard.restore(history(20, ratios))
    await coordinator.async_refresh()
    # Of 20 days, all but two (0.5 and 0.6) reached 0.65 of the forecast.
    for day in ("today", "tomorrow"):
        state = hass.states.get(PLANT.format(day))
        assert state.attributes["cautious"] == pytest.approx(
            0.65 * float(state.state), abs=0.002
        )
        assert state.attributes["cautious_reached"] == 90.0
        roof = hass.states.get(surface("roof", day))
        assert roof.attributes["cautious"] == pytest.approx(
            0.65 * float(roof.state), abs=0.002
        )
        assert roof.attributes["cautious_reached"] == 90.0


async def test_no_source_no_forecast_entities(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    registry = er.async_get(hass)
    assert not [
        e for e in registry.entities.values() if "forecast_energy" in e.unique_id
    ]
    assert await async_get_solar_forecast(hass, sunny_plant.entry_id) is None


async def test_energy_dashboard_gets_wh_per_hour(
    hass: HomeAssistant, forecast_plant: MockConfigEntry
) -> None:
    result = await async_get_solar_forecast(hass, forecast_plant.entry_id)
    assert set(result) == {"wh_hours"}
    hours = {datetime.fromisoformat(k): v for k, v in result["wh_hours"].items()}
    assert all(isinstance(v, float) for v in hours.values())
    assert all(h.tzinfo is not None for h in hours)
    assert all(h.minute == h.second == 0 for h in hours)
    assert len(hours) == 4 * 24
    assert hours[NIGHT] == 0
    assert hours[NOON] > 0
    # The hours of the local day add up to the sensor.
    local = dt_util.as_local(NOON).date()
    today = sum(v for h, v in hours.items() if dt_util.as_local(h).date() == local)
    assert today / 1000 == pytest.approx(value(hass, PLANT.format("today")), abs=0.01)


async def test_energy_dashboard_without_data(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    assert await async_get_solar_forecast(hass, "unknown") is None
    # Once the last interval has passed there is nothing left to show.
    await move(hass, freezer, NIGHT + timedelta(days=5))
    assert await async_get_solar_forecast(hass, forecast_plant.entry_id) is None
    for day in DAYS:
        assert value(hass, PLANT.format(day)) is None
    await hass.config_entries.async_unload(forecast_plant.entry_id)
    assert await async_get_solar_forecast(hass, forecast_plant.entry_id) is None
