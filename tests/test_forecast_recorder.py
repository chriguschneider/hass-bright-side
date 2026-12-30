"""The power curve stays out of the database (no network).

A module of its own: the recorder must start before ``hass``, so it joins the
autouse fixture here, and every other test runs without it.
"""

from __future__ import annotations

from datetime import timedelta
from unittest.mock import AsyncMock

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.recorder import Recorder
from homeassistant.components.recorder.history import get_significant_states
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.components.recorder.common import (
    async_wait_recording_done,
)

from .synthetic import NOON
from .test_forecast_sensors import PLANT, fetch, set_up  # noqa: F401


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(recorder_mock, enable_custom_integrations):
    """Start the recorder, then load custom_components/ from this repo."""
    return


async def test_the_power_curve_is_not_recorded(
    recorder_mock: Recorder,
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
) -> None:
    await set_up(hass, config_entry, freezer)
    entity_id = PLANT.format("today")
    assert hass.states.get(entity_id).attributes["watts"]
    await async_wait_recording_done(hass)
    history = await recorder_mock.async_add_executor_job(
        get_significant_states, hass, NOON - timedelta(hours=1), None, [entity_id]
    )
    recorded = history[entity_id]
    assert recorded
    assert all("watts" not in s.attributes for s in recorded)
    # Only the curve: the rest of the attributes is kept.
    assert all("cautious" in s.attributes for s in recorded)
