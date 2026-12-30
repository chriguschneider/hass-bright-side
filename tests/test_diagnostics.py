"""Diagnostics are downloadable and do not tell where the plant stands."""

from __future__ import annotations

import json

from homeassistant.components.diagnostics import REDACTED
from homeassistant.core import HomeAssistant
from homeassistant.helpers.json import ExtendedJSONEncoder
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.bright_side.diagnostics import (
    async_get_config_entry_diagnostics,
)

from .synthetic import LATITUDE


async def test_diagnostics_hide_the_location(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    # Called directly: the HTTP download would refuse its token at a frozen time.
    # The round trip through JSON is what the download does.
    result = json.loads(
        json.dumps(
            await async_get_config_entry_diagnostics(hass, sunny_plant),
            cls=ExtendedJSONEncoder,
        )
    )

    plant = result["coordinator"]["data"]["plant"]
    # Sun position and clear-sky values would give away latitude and longitude.
    assert plant["sun"] == REDACTED
    assert plant["light"]["clear_sky_dni"] == REDACTED
    assert plant["light"]["clear_sky_index"] == REDACTED
    assert plant["light"]["direct_horizontal"] == REDACTED
    roof = result["entry"]["subentries"][0]
    assert roof["title"] == "Roof"
    assert roof["data"]["horizon"] == REDACTED
    assert str(LATITUDE) not in json.dumps(result)
    # Still useful for a bug report.
    assert plant["reason"] == "ok"
    assert plant["light"]["dni"] > 600
    # Four panels, and two surfaces that are each calculated as one panel.
    assert len(result["learned_sun_positions"]) == 6
