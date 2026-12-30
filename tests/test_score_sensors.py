"""The hit rate of the forecast as sensors (no network)."""

from __future__ import annotations

from datetime import datetime, timedelta
from unittest.mock import AsyncMock

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from .conftest import shine
from .synthetic import NIGHT, NOON, sun
from .test_forecast_sensors import fetch, set_up  # noqa: F401

PLANT = "sensor.solar_twin_forecast_error_{}"
STEP = timedelta(minutes=10)


async def walk(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, start: datetime, end: datetime
) -> None:
    """Let the clear sky of the forecast shine, a reading every ten minutes."""
    when = start
    while when <= end:
        up = sun(when).elevation > 0
        freezer.move_to(when)
        shine(hass, when, 700 if up else 0, 90 if up else 0)
        async_fire_time_changed(hass, when)
        await hass.async_block_till_done(wait_background_tasks=True)
        when += STEP


def value(hass: HomeAssistant, entity_id: str) -> float | None:
    state = hass.states.get(entity_id).state
    return None if state == "unknown" else float(state)


@pytest.fixture
async def scored(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
) -> MockConfigEntry:
    """Set up on a sunny noon; the next day goes as forecast and is over."""
    await set_up(hass, config_entry, freezer)
    # Local midnight in London is 23:00 UTC in June.
    await walk(hass, freezer, NOON, NIGHT + timedelta(days=2))
    return config_entry


@pytest.mark.usefixtures("scored")
async def test_a_day_as_forecast(hass: HomeAssistant) -> None:
    yesterday = value(hass, PLANT.format("yesterday"))
    window = value(hass, PLANT.format("30_days"))
    assert yesterday is not None
    assert window is not None
    # The sky did what the forecast said. What is left: the invented panels
    # see an even sky at 18 °C, the forecast expects a darker sky opposite
    # the sun at 20 °C, and quarter-hour means meet readings every ten minutes.
    # Home Assistant fires its timers at a random split second, which moves the
    # result by a few tenths; the back roof ends close to -10.
    assert abs(yesterday) < 12
    assert window == pytest.approx(abs(yesterday), abs=0.1)
    state = hass.states.get(PLANT.format("30_days"))
    assert state.attributes["unit_of_measurement"] == "%"
    # The afternoon of the day of setup was seen, its morning and forecast not.
    assert state.attributes["days"] == 1
    assert state.attributes["missing_days"] == 1
    assert state.attributes["curtailed_days"] == 0
    assert hass.states.get(PLANT.format("yesterday")).attributes["left_out"] is None

    for name in ("roof", "back_roof", "wall"):
        assert abs(value(hass, f"sensor.{name}_forecast_error_yesterday")) < 12

    # Midsummer sun on the south windows, announced and seen.
    south = hass.states.get("sensor.south_windows_sun_forecast_hit_rate")
    assert float(south.state) == 100
    assert south.attributes["hits"] == 1
    north = hass.states.get("sensor.north_windows_sun_forecast_hit_rate").attributes
    assert north["hits"] + north["missed"] + north["in_vain"] + north["quiet"] == 1


async def test_the_score_survives_a_reload(
    hass: HomeAssistant, scored: MockConfigEntry
) -> None:
    before = value(hass, PLANT.format("30_days"))
    assert await hass.config_entries.async_reload(scored.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert value(hass, PLANT.format("30_days")) == pytest.approx(
        before, abs=0.15
    )
    assert hass.states.get(PLANT.format("30_days")).attributes["days"] == 1


async def test_no_source_no_score_entities(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    registry = er.async_get(hass)
    assert not [
        e
        for e in registry.entities.values()
        if "forecast_error" in e.unique_id or "hit_rate" in e.unique_id
    ]
