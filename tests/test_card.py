"""The bundled card: served, loaded on dashboards, told what the plant is."""

from __future__ import annotations

from datetime import datetime, timedelta
from http import HTTPStatus
from pathlib import Path
from shutil import copytree
from unittest.mock import AsyncMock, Mock

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.typing import (
    ClientSessionGenerator,
    WebSocketGenerator,
)

from custom_components.bright_side import card as card_module
from custom_components.bright_side.card import CARD_URL, FRONTEND
from custom_components.bright_side.const import VERSION

from .conftest import PANELS, shine
from .synthetic import LATITUDE, LONGITUDE, NOON
from .test_forecast_sensors import fetch, forecast_plant, set_up  # noqa: F401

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


async def test_open_windows_learn_which_files_are_current(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """The name of the folder, which a module knows from its own address."""
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "bright_side/layout"})
    served = (await client.receive_json())["result"]["frontend"]
    assert hass.data[CARD_URL] == f"/bright_side/{served}/bright-side-card.js"
    assert served == card_module._fingerprint()


def test_every_change_of_a_file_gives_a_new_address(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    frontend = copytree(FRONTEND, tmp_path / "frontend")
    before = card_module._fingerprint()
    monkeypatch.setattr(card_module, "FRONTEND", frontend)
    assert card_module._fingerprint() == before
    seen = {before}
    # Every module counts, not only the one dashboards load.
    for path in sorted(frontend.glob("*.js")):
        original = path.read_bytes()
        path.write_bytes(original + b" ")
        seen.add(card_module._fingerprint())
        path.write_bytes(original)
    assert card_module._fingerprint() == before
    (frontend / "day.js").rename(frontend / "days.js")
    seen.add(card_module._fingerprint())
    assert len(seen) == 2 + len(list(frontend.glob("*.js")))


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

    assert reply["result"]["entry_id"] == sunny_plant.entry_id
    # No weather source was chosen.
    assert set(reply["result"]["forecast"].values()) == {None}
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
    assert south["tilt"] == 90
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


async def _forecast(client) -> dict:
    await client.send_json_auto_id({"type": "bright_side/forecast"})
    return (await client.receive_json())["result"]


async def test_forecast_of_the_rest_of_today(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,  # noqa: F811
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    """Per panel, and the same energy as the sensor says."""
    client = await hass_ws_client(hass, hass_read_only_access_token)
    result = await _forecast(client)
    assert result["minutes"] == 15
    times = [datetime.fromisoformat(t) for t in result["times"]]
    now = dt_util.utcnow()
    assert times[0] <= now < times[1]
    midnight = dt_util.start_of_local_day() + timedelta(days=1)
    assert times[-1] + timedelta(minutes=15) == midnight

    # The four panels of the roof, and two surfaces as a whole.
    assert [p["panel"] for p in result["panels"]] == [
        *("1.1", "1.2", "1.3", "1.4"),
        None,
        None,
    ]
    assert all(len(p["watts"]) == len(times) for p in result["panels"])
    assert result["panels"][0]["watts"][0] > 0
    assert {p["watts"][-1] for p in result["panels"]} == {0}
    started = (now - times[0]).total_seconds() / 900
    energy = sum(
        sum(p["watts"]) - started * p["watts"][0] for p in result["panels"]
    )
    remaining = hass.states.get("sensor.bright_side_forecast_energy_remaining_today")
    assert energy / 4000 == pytest.approx(float(remaining.state), abs=0.02)

    south, north = result["facades"]
    assert south["direct"][0] > 100
    assert north["direct"][0] == 0


async def test_no_forecast_without_a_source(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    result = await _forecast(await hass_ws_client(hass))
    assert result["times"] == []
    assert result["complete"] is False
    assert {str(p["watts"]) for p in result["panels"]} == {"[]"}


@pytest.fixture
async def forecast_hours(
    request: pytest.FixtureRequest,
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
) -> int:
    """The plant with a forecast that ends so many hours after noon."""
    end = NOON + timedelta(hours=request.param)
    fetch.return_value = [i for i in fetch.return_value if i.end <= end]
    await set_up(hass, config_entry, freezer)
    return request.param


@pytest.mark.parametrize(
    ("forecast_hours", "complete"),
    # Sunset is at about 20:20 UTC: what is missing after it is no energy.
    [(11, True), (9, True), (8, False), (3, False)],
    indirect=["forecast_hours"],
)
async def test_a_forecast_that_ends_early_says_so(
    hass: HomeAssistant,
    forecast_hours: int,
    hass_ws_client: WebSocketGenerator,
    complete: bool,
) -> None:
    """By the same rule as the sensor: both know it, or neither does."""
    result = await _forecast(await hass_ws_client(hass))
    # Dark quarters are known without a forecast, so the times tell no more than this.
    assert len(result["times"]) >= forecast_hours * 4
    assert result["complete"] is complete
    remaining = hass.states.get("sensor.bright_side_forecast_energy_remaining_today")
    assert (remaining.state != "unknown") is complete


async def _shade(client, action: str = "", **values) -> dict:
    await client.send_json_auto_id({"type": f"bright_side/shading{action}", **values})
    return await client.receive_json()


async def _blocked(client, surface: str, panel: str | None) -> dict[str, float]:
    result = (await _shade(client))["result"]
    assert (result["azimuth"], result["elevation"]) == (10, 6)
    return next(
        p["blocked"]
        for p in result["panels"]
        if (p["surface"], p["panel"]) == (surface, panel)
    )


async def test_shade_is_accepted_and_forgotten(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict,
) -> None:
    """Known at once, stored at once, and only for the panel that was meant."""
    shine(hass, NOON, 700, 90, {PANELS[0]: 0.25})
    await sunny_plant.runtime_data.coordinator.async_refresh()
    client = await hass_ws_client(hass)
    panel = {"entry_id": sunny_plant.entry_id, "surface": "roof", "panel": "1.1"}
    # Nothing was learned on one day alone.
    assert await _blocked(client, "roof", "1.1") == {}
    assert hass.states.get("sensor.roof_panel_1_1_shading").attributes["learned"] is (
        False
    )

    assert (await _shade(client, "/accept", **panel))["success"]
    (share,) = (await _blocked(client, "roof", "1.1")).values()
    # The bin holds the bright moment of the setup as well.
    assert 0.3 < share < 0.8
    assert await _blocked(client, "roof", "1.2") == {}
    state = hass.states.get("sensor.roof_panel_1_1_shading")
    assert state.attributes["learned"] is True
    assert float(state.state) == pytest.approx(share * 100, abs=0.2)
    key = f"bright_side.{sunny_plant.entry_id}.shading"
    stored = hass_storage[key]["data"]["shading"]
    (bin_,) = stored[PANELS[0]].values()
    assert len(bin_["history"]) == 2

    assert (await _shade(client, "/forget", **panel))["success"]
    assert await _blocked(client, "roof", "1.1") == {}


def _spy_on_years(monkeypatch: pytest.MonkeyPatch) -> Mock:
    spy = Mock(wraps=card_module.shade_years)
    monkeypatch.setattr(card_module, "shade_years", spy)
    return spy


async def _panels(client) -> list[dict]:
    return (await _shade(client))["result"]["panels"]


async def test_shade_of_a_year(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    """Per panel, also for who may only look; the rest of the answer stays."""
    client = await hass_ws_client(hass, hass_read_only_access_token)
    panels = await _panels(client)
    assert [set(p) for p in panels] == [{"surface", "panel", "blocked", "year"}] * 6
    assert [p["blocked"] for p in panels] == [{}] * 6
    assert {p["year"]["learned"] for p in panels} == {0}
    # Only the roof has a horizon.
    *roof, back, wall = (p["year"]["blocked"] for p in panels)
    # So low that it takes next to nothing.
    assert len(set(roof)) == 1 and roof[0] < 0.05
    assert back == wall == 0


async def test_shade_of_a_year_is_kept_until_something_changes(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    spy = _spy_on_years(monkeypatch)
    shine(hass, NOON, 700, 90, {PANELS[0]: 0.25})
    await sunny_plant.runtime_data.coordinator.async_refresh()
    client = await hass_ws_client(hass)
    panel = {"entry_id": sunny_plant.entry_id, "surface": "roof", "panel": "1.1"}
    first = await _panels(client)
    assert await _panels(client) == first
    assert spy.call_count == 1

    assert (await _shade(client, "/accept", **panel))["success"]
    accepted = (await _panels(client))[0]["year"]
    assert spy.call_count == 2
    assert accepted["learned"] > 0

    assert (await _shade(client, "/forget", **panel))["success"]
    assert await _panels(client) == first
    assert spy.call_count == 3

    hass.config.latitude = LATITUDE - 5
    await _panels(client)
    assert spy.call_count == 4

    freezer.move_to(dt_util.start_of_local_day() + timedelta(days=1, minutes=1))
    await _panels(client)
    assert spy.call_count == 5


async def test_a_failed_year_is_calculated_again(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    spy = _spy_on_years(monkeypatch)
    spy.side_effect = [ValueError, {u: None for u in (*PANELS, "back", "wall")}]
    client = await hass_ws_client(hass)
    assert not (await _shade(client))["success"]
    assert [p["year"] for p in await _panels(client)] == [None] * 6


async def test_shade_needs_direct_sun(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    freezer: FrozenDateTimeFactory,
) -> None:
    """A surface with one sensor learns too, but not from a grey sky."""
    client = await hass_ws_client(hass)
    wall = {"entry_id": sunny_plant.entry_id, "surface": "wall"}
    assert (await _shade(client, "/accept", **wall))["success"]
    known = await _blocked(client, "wall", None)
    assert len(known) == 1

    # In the next bin; much later the token of the client would have expired.
    later = NOON + timedelta(minutes=25)
    freezer.move_to(later)
    shine(hass, later, 0, 180)
    await sunny_plant.runtime_data.coordinator.async_refresh()
    reply = await _shade(client, "/accept", **wall)
    assert reply["error"]["code"] == "no_value"
    assert await _blocked(client, "wall", None) == known


@pytest.mark.parametrize(
    ("values", "code"),
    [
        ({"surface": "roof", "panel": "9.9"}, "not_found"),
        ({"surface": "roof"}, "not_found"),
        ({"surface": "south"}, "not_found"),
        ({"surface": "wall", "entry_id": "other"}, "not_found"),
        ({"surface": "wall", "panel": ["1.1"]}, "invalid_format"),
    ],
)
async def test_shade_is_checked(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    values: dict,
    code: str,
) -> None:
    client = await hass_ws_client(hass)
    message = {"entry_id": sunny_plant.entry_id, **values}
    reply = await _shade(client, "/accept", **message)
    assert not reply["success"]
    assert reply["error"]["code"] == code


async def test_only_administrators_change_what_was_learned(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    client = await hass_ws_client(hass, hass_read_only_access_token)
    panel = {"entry_id": sunny_plant.entry_id, "surface": "roof", "panel": "1.1"}
    for action in ("/accept", "/forget"):
        reply = await _shade(client, action, **panel)
        assert reply["error"]["code"] == "unauthorized"
    assert (await _shade(client))["success"]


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
