"""Diagnostics are downloadable and do not tell where the plant stands."""

from __future__ import annotations

import json
from dataclasses import fields, make_dataclass
from unittest.mock import AsyncMock

from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.diagnostics import REDACTED
from homeassistant.core import HomeAssistant
from homeassistant.helpers.json import ExtendedJSONEncoder
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.bright_side.const import CONF_STATION
from custom_components.bright_side.coordinator import TwinData
from custom_components.bright_side.diagnostics import (
    async_get_config_entry_diagnostics,
)

from .synthetic import LATITUDE
from .test_forecast_sensors import fetch, set_up  # noqa: F401

# Each of these, with the time of day, gives away the sun or the longitude.
GIVES_AWAY_THE_SUN = {
    "sun",
    "light",
    "dni",
    "dhi",
    "ghi",
    "direct_horizontal",
    "clear_sky_dni",
    "clear_sky_index",
    "irradiance",
    "expected_power",
    "shading",
    "outlook",
    "first_sun",
    "peak_today",
    "peak_tomorrow",
    "today_curve",
    "tomorrow_curve",
    "sunshine_today",
    "updated",
    "first_start",
    "last_end",
    "next_refresh",
}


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
    roof = result["entry"]["subentries"][0]
    assert roof["title"] == "Roof"
    assert roof["data"]["horizon"] == REDACTED
    assert str(LATITUDE) not in json.dumps(result)
    # Still useful for a bug report.
    assert plant["reason"] == "ok"
    assert plant["valid"] is True
    # Four panels, and two surfaces that are each calculated as one panel.
    assert len(result["learned_sun_positions"]) == 6
    assert len(plant["panels"]) == 6


def keys(node) -> set[str]:
    """Every key of a nested structure, below the entry's own configuration."""
    if isinstance(node, dict):
        return set(node) | {k for v in node.values() for k in keys(v)}
    if isinstance(node, list):
        return {k for v in node for k in keys(v)}
    return set()


async def diagnostics(hass: HomeAssistant, entry: MockConfigEntry) -> dict:
    return json.loads(
        json.dumps(
            await async_get_config_entry_diagnostics(hass, entry),
            cls=ExtendedJSONEncoder,
        )
    )


async def test_nothing_allows_the_sun_to_be_derived(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
) -> None:
    hass.states.async_set("sensor.invented_station", "100", {})
    hass.config_entries.async_update_entry(
        config_entry,
        options={**config_entry.options, CONF_STATION: "sensor.invented_station"},
    )
    await set_up(hass, config_entry, freezer)
    coordinator = config_entry.runtime_data.coordinator
    # The test is only worth something while the values exist to be leaked.
    assert coordinator.data.outlook
    assert coordinator.data.forecast_energy is not None
    assert coordinator.data.station is not None
    assert coordinator.forecast is not None

    result = await diagnostics(hass, config_entry)

    data = result["coordinator"]["data"]
    assert not keys(data) & GIVES_AWAY_THE_SUN
    assert not keys(result["forecast"]) & GIVES_AWAY_THE_SUN
    assert not keys(result["coordinator"]) & {"light", "sun", "outlook"}
    # The light, whatever it is called, is not in the file as a number.
    light = coordinator.data.plant.light
    text = json.dumps(result)
    for number in (light.dni, light.dhi, light.ghi, light.direct_horizontal):
        assert str(number) not in text
    # Still useful for a bug report.
    assert data["plant"]["reason"] == "ok"
    assert data["forecast_source"] == coordinator.data.forecast_source
    assert data["outlook_facades"] == 2
    assert data["station"] == {
        "today": coordinator.data.station.today.share,
        "yesterday": coordinator.data.station.yesterday.share,
    }
    assert result["forecast"]["source"] == coordinator.forecast.source
    assert result["forecast"]["intervals"] > 0
    assert result["forecast"]["age_minutes"] == 0
    assert result["forecast"]["failures"] == 0


async def test_a_new_field_is_not_exported_until_it_is_listed(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    coordinator = sunny_plant.runtime_data.coordinator
    extended = make_dataclass("Extended", [("leaky", float, 0.0)], bases=(TwinData,))
    values = {f.name: getattr(coordinator.data, f.name) for f in fields(TwinData)}
    coordinator.data = extended(**values, leaky=123456.789)

    assert "123456.789" not in json.dumps(await diagnostics(hass, sunny_plant))


async def test_the_reason_and_the_missing_sensors_stay(
    hass: HomeAssistant, sunny_plant: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    coordinator = sunny_plant.runtime_data.coordinator
    coordinator.last_exception = RuntimeError("weather source unreachable")
    coordinator.last_update_success = False

    result = await diagnostics(hass, sunny_plant)

    assert result["coordinator"]["last_update_success"] is False
    assert "weather source unreachable" in result["coordinator"]["last_exception"]
    assert result["coordinator"]["data"]["plant"]["reason"] == "ok"


async def test_the_history_is_only_counted(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
) -> None:
    """The energies of the days follow their length (ADR-0014)."""
    await set_up(hass, config_entry, freezer)
    history = config_entry.runtime_data.history.days
    (day, row), *_ = history.as_dict()["days"].items()
    energies = history.day(day).forecast

    result = await diagnostics(hass, config_entry)

    assert result["history"] == {"days": 1, "energy_days": 0}
    text = json.dumps(result)
    assert day not in text
    assert row not in text
    assert str(sum(energies)) not in text
    assert str(max(energies)) not in text
