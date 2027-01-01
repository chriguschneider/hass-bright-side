"""The page in the sidebar: the switch, its commands, the stored arrangement."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from homeassistant.components import frontend
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.typing import (
    ClientSessionGenerator,
    WebSocketGenerator,
)

from custom_components.bright_side.const import (
    CONF_SIDEBAR,
    CONF_STATION,
    CONF_UPDATE_INTERVAL,
    DOMAIN,
)
from custom_components.bright_side.page import PAGE_PATH

from .conftest import SUBENTRIES
from .synthetic import LATITUDE
from .test_forecast_sensors import fetch, forecast_plant, history  # noqa: F401

CHIMNEY = {
    "type": "chimney",
    "surface": "Back roof",
    "row": 1,
    "column": 2,
    "width": 1,
    "height": 0.5,
}


def _panel(hass: HomeAssistant) -> frontend.Panel | None:
    return hass.data.get(frontend.DATA_PANELS, {}).get(PAGE_PATH)


async def _switch(hass: HomeAssistant, entry: MockConfigEntry, on: bool) -> None:
    """As the options form does it."""
    flow = await hass.config_entries.options.async_init(entry.entry_id)
    await hass.config_entries.options.async_configure(
        flow["flow_id"], {CONF_UPDATE_INTERVAL: 5, CONF_SIDEBAR: on}
    )
    await hass.async_block_till_done()


async def _ask(client, command: str, **values: Any) -> dict:
    await client.send_json_auto_id({"type": f"{DOMAIN}/{command}", **values})
    return await client.receive_json()


# --- In the sidebar ---------------------------------------------------------


async def test_the_page_comes_and_goes_with_the_option(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    assert _panel(hass) is None

    await _switch(hass, sunny_plant, True)
    panel = _panel(hass)
    assert panel is not None
    assert (panel.sidebar_title, panel.require_admin) == ("Bright Side", False)

    await _switch(hass, sunny_plant, False)
    assert _panel(hass) is None


async def test_the_page_goes_with_the_entry(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    await _switch(hass, sunny_plant, True)
    assert await hass.config_entries.async_unload(sunny_plant.entry_id)
    assert _panel(hass) is None

    assert await hass.config_entries.async_setup(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert _panel(hass) is not None

    await hass.config_entries.async_remove(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert _panel(hass) is None


async def test_the_page_is_served_beside_the_card_and_only_on_demand(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_client: ClientSessionGenerator,
) -> None:
    await _switch(hass, sunny_plant, True)
    url = _panel(hass).config["_panel_custom"]["module_url"]
    assert url not in hass.data[frontend.DATA_EXTRA_MODULE_URL].urls
    response = await (await hass_client()).get(url)
    assert response.status == HTTPStatus.OK
    assert "bright-side-page" in await response.text()


async def test_a_taken_address_does_not_stop_the_plant(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    frontend.async_register_built_in_panel(
        hass, "lovelace", "Mine", frontend_url_path=PAGE_PATH
    )
    await _switch(hass, sunny_plant, True)
    assert sunny_plant.runtime_data.coordinator.last_update_success
    assert "the address /bright-side is taken" in caplog.text

    # What belongs to somebody else stays.
    await _switch(hass, sunny_plant, False)
    assert _panel(hass).sidebar_title == "Mine"


async def test_two_plants_share_the_page(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """Set up as today only one can be, but nothing here depends on that."""
    other = MockConfigEntry(
        domain=DOMAIN,
        entry_id="hut",
        title="Hut",
        options={CONF_SIDEBAR: True},
        subentries_data=SUBENTRIES[1:2],
    )
    other.add_to_hass(hass)
    assert await hass.config_entries.async_setup(other.entry_id)
    await hass.async_block_till_done()
    await _switch(hass, sunny_plant, True)

    client = await hass_ws_client(hass)
    plants = (await _ask(client, "page"))["result"]["plants"]
    assert {p["title"] for p in plants} == {"Bright Side", "Hut"}
    layout = (await _ask(client, "layout", entry_id="hut"))["result"]
    assert [s["name"] for s in layout["surfaces"]] == ["Back roof"]

    assert await hass.config_entries.async_unload(other.entry_id)
    assert _panel(hass) is not None
    assert await hass.config_entries.async_unload(sunny_plant.entry_id)
    assert _panel(hass) is None


# --- What it asks for --------------------------------------------------------


async def test_inputs_without_forecast_and_station(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    await _switch(hass, sunny_plant, True)
    client = await hass_ws_client(hass, hass_read_only_access_token)
    assert (await _ask(client, "page"))["result"] == {
        "plants": [{"entry_id": sunny_plant.entry_id, "title": "Bright Side"}],
        "forecast": None,
        "station": None,
    }
    assert (await _ask(client, "score"))["result"] == {
        "window": 30,
        "days": [],
        "error": None,
        "bias": None,
    }


async def test_inputs_are_named_without_the_place(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,  # noqa: F811
    hass_ws_client: WebSocketGenerator,
) -> None:
    station = "sensor.my_village_radiation"
    hass.states.async_set(station, "600", {"unit_of_measurement": "W/m²"})
    hass.config_entries.async_update_entry(
        forecast_plant, options={**forecast_plant.options, CONF_STATION: station}
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    client = await hass_ws_client(hass)
    reply = (await _ask(client, "page"))["result"]
    assert reply["forecast"] == {"source": "open_meteo", "age": 0}
    assert reply["station"] == {"reports": True}
    assert "my_village" not in str(reply) and str(LATITUDE) not in str(reply)


async def test_the_days_behind_the_hit_rate(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,  # noqa: F811
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    coordinator = forecast_plant.runtime_data.coordinator
    coordinator.scorecard.restore(history(3, [0.8, 1.0, 1.0]))
    client = await hass_ws_client(hass, hass_read_only_access_token)
    score = (await _ask(client, "score"))["result"]
    assert [d["left_out"] for d in score["days"]] == [None] * 3
    # Three surfaces with 10 kWh each.
    assert [d["forecast"] for d in score["days"]] == [30] * 3
    assert sorted(d["measured"] for d in score["days"]) == [24, 30, 30]
    assert score["error"] == pytest.approx(6 / 84, abs=0.001)
    assert score["bias"] == pytest.approx(6 / 84, abs=0.001)


# --- The arrangement ---------------------------------------------------------


async def _store(client, entry: MockConfigEntry, arrangement: Any) -> dict:
    return await _ask(
        client, "arrangement/set", entry_id=entry.entry_id, arrangement=arrangement
    )


async def _stored(client) -> dict:
    return (await _ask(client, "layout"))["result"]["arrangement"]


async def test_the_arrangement_is_kept_by_id_and_survives_a_reload(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    assert await _stored(client) == {}
    reply = await _store(
        client,
        sunny_plant,
        {
            "rotate": 90,
            "surfaces": {"Roof": {"mirror": True, "panels": {"1.1": [2, 1]}}},
            "obstacles": [CHIMNEY],
        },
    )
    expected = {
        "rotate": 90,
        "surfaces": {"roof": {"mirror": True, "panels": {"1.1": [2, 1]}}},
        "obstacles": [{**CHIMNEY, "surface": "back"}],
    }
    assert reply["result"] == expected

    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert await _stored(client) == expected

    assert (await _store(client, sunny_plant, {}))["result"] == {}
    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert await _stored(client) == {}


async def test_the_arrangement_forgets_what_is_gone(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    await _store(
        client,
        sunny_plant,
        {
            "surfaces": {
                "roof": {"panels": {"1.1": [2, 1], "9.9": [3, 1]}},
                "back": {"upright": True},
            },
            "obstacles": [CHIMNEY],
        },
    )
    hass.config_entries.async_remove_subentry(sunny_plant, "back")
    await hass.async_block_till_done()
    assert await _stored(client) == {"surfaces": {"roof": {"panels": {"1.1": [2, 1]}}}}


@pytest.mark.parametrize(
    "arrangement",
    [
        {"rotate": 45},
        {"rotate": True},
        {"title": "Mine"},
        {"surfaces": {"roof": {"columns": 0}}},
        {"surfaces": {"roof": {"panels": {"1.1": [1]}}}},
        {"surfaces": {"roof": {"move": [1e9, 0]}}},
        {"obstacles": [{**CHIMNEY, "type": "tree"}]},
        {"obstacles": [{**CHIMNEY, "width": 0}]},
        {"obstacles": [CHIMNEY] * 101},
        [],
    ],
)
async def test_nonsense_is_not_stored(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    arrangement: Any,
) -> None:
    client = await hass_ws_client(hass)
    reply = await _store(client, sunny_plant, arrangement)
    assert reply["error"]["code"] == "invalid_format"
    assert await _stored(client) == {}


async def test_an_unknown_surface_is_refused(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    reply = await _store(client, sunny_plant, {"surfaces": {"Shed": {"columns": 2}}})
    assert reply["error"]["code"] == "not_found"
    assert await _stored(client) == {}


async def test_only_administrators_arrange(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    client = await hass_ws_client(hass, hass_read_only_access_token)
    reply = await _store(client, sunny_plant, {"rotate": 90})
    assert reply["error"]["code"] == "unauthorized"
    assert await _stored(client) == {}


async def test_the_arrangement_goes_with_the_entry(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
) -> None:
    client = await hass_ws_client(hass)
    await _store(client, sunny_plant, {"rotate": 90})
    key = f"{DOMAIN}.{sunny_plant.entry_id}.arrangement"
    assert hass_storage[key]["data"] == {"rotate": 90}
    await hass.config_entries.async_remove(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert key not in hass_storage


async def test_a_damaged_arrangement_means_automatic(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    caplog: pytest.LogCaptureFixture,
) -> None:
    key = f"{DOMAIN}.{sunny_plant.entry_id}.arrangement"
    await Store(hass, 1, key).async_save({"rotate": "sideways"})
    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert await _stored(await hass_ws_client(hass)) == {}
    assert "using the automatic one" in caplog.text
