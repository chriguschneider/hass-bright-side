"""The bundled card: served, loaded on dashboards, told what the plant is."""

from __future__ import annotations

from http import HTTPStatus
from pathlib import Path

from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.typing import (
    ClientSessionGenerator,
    WebSocketGenerator,
)

from custom_components.bright_side.card import CARD_URL, FRONTEND
from custom_components.bright_side.const import VERSION

from .conftest import PANELS
from .synthetic import LATITUDE, LONGITUDE

# `sunny_plant` comes before the clients: it sets the clock, and an access
# token from before that would have expired.


def _loaded(hass: HomeAssistant) -> bool:
    return hass.data[CARD_URL] in hass.data[DATA_EXTRA_MODULE_URL].urls


async def test_card_stays_while_the_plant_is_away(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    """A dashboard opened during a reload must not lack the card."""
    assert _loaded(hass)

    assert await hass.config_entries.async_unload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert sunny_plant.state is ConfigEntryState.NOT_LOADED
    assert _loaded(hass)

    assert await hass.config_entries.async_setup(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert _loaded(hass)


async def test_every_module_is_served_from_one_folder(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    sunny_plant: MockConfigEntry,
) -> None:
    """They import each other by relative path."""
    client = await hass_client()
    folder = hass.data[CARD_URL].rpartition("/")[0]
    files = sorted(p.name for p in FRONTEND.glob("*.js"))
    assert "bright-side-card.js" in files and "bright-side-card-editor.js" in files
    for name in files:
        response = await client.get(f"{folder}/{name}")
        assert response.status == HTTPStatus.OK
    card = await (await client.get(hass.data[CARD_URL])).text()
    assert f"CARD_VERSION = '{VERSION}'" in card


async def test_layout_describes_the_plant(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    """Also for people who may only look at dashboards."""
    client = await hass_ws_client(hass, hass_read_only_access_token)
    await client.send_json_auto_id({"type": "bright_side/layout"})
    reply = await client.receive_json()
    assert reply["success"]
    roof, back, wall = reply["result"]["surfaces"]

    assert roof["name"] == "Roof"
    assert (roof["azimuth"], roof["tilt"], roof["peak_power"]) == (180, 35, 1600)
    assert roof["power"] is None
    assert [p["power"] for p in roof["panels"]] == list(PANELS)
    assert [p["label"] for p in roof["panels"]] == ["1.1", "1.2", "1.3", "1.4"]
    for key in ("shading", "performance"):
        assert hass.states.get(roof["panels"][0][key]) is not None
    for key in ("performance", "weak_panel"):
        assert hass.states.get(roof[key]) is not None

    assert (back["panels"], back["power"]) == ([], "sensor.back_power")
    assert hass.states.get(back["shading"]) is not None
    assert wall["tilt"] == 90

    south, north = reply["result"]["facades"]
    assert (south["name"], south["azimuth"]) == ("South windows", 180)
    for key in ("irradiance", "shade"):
        assert hass.states.get(south[key]) is not None
        assert south[key] != north[key]

    # Everybody who can open a dashboard can ask, so no location (ADR-0002).
    text = str(reply["result"])
    assert str(LATITUDE) not in text and str(LONGITUDE or "longitude") not in text


async def test_layout_follows_renamed_and_disabled_entities(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)

    async def first_panel() -> dict:
        await client.send_json_auto_id({"type": "bright_side/layout"})
        return (await client.receive_json())["result"]["surfaces"][0]["panels"][0]

    before = await first_panel()
    registry = er.async_get(hass)
    registry.async_update_entity(before["shading"], new_entity_id="sensor.shady")
    registry.async_update_entity(
        before["performance"], disabled_by=er.RegistryEntryDisabler.USER
    )
    await hass.async_block_till_done()
    after = await first_panel()
    assert after["shading"] == "sensor.shady"
    assert after["performance"] is None


async def test_layout_without_a_plant(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    assert await hass.config_entries.async_unload(sunny_plant.entry_id)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "bright_side/layout"})
    reply = await client.receive_json()
    assert not reply["success"]
    assert reply["error"]["code"] == "not_found"


def test_release_zip_carries_the_frontend() -> None:
    """HACS installs the zip, so the card must be in it."""
    root = Path(__file__).resolve().parent.parent
    release = (root / ".github" / "workflows" / "release.yml").read_text(
        encoding="utf-8"
    )
    assert 'zip -r -X "$GITHUB_WORKSPACE/bright_side.zip" .' in release
    assert "git ls-files" in release
