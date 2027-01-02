"""Panels that need somebody, from invented statistics in a real recorder.

A module of its own, like ``test_history_recorder.py``: the recorder must start
before ``hass``.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from homeassistant.core import CoreState, HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.typing import WebSocketGenerator

from custom_components.bright_side.const import DOMAIN

from .conftest import PANELS
from .test_history_recorder import (  # noqa: F401
    KEY,
    TODAY,
    WATTS,
    YESTERDAY,
    auto_enable_custom_integrations,
    london,
    record,
    set_up_while_starting,
    settle,
)


async def ask(client) -> tuple[list[dict[str, Any]], int, int]:
    await client.send_json_auto_id({"type": f"{DOMAIN}/page"})
    page = (await client.receive_json())["result"]
    return page["needs"], page["compared"], page["total"]


async def test_a_start_after_a_pause(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_storage: dict[str, Any],
    hass_ws_client: WebSocketGenerator,
) -> None:
    """One panel was silent before the pause, another one has been since."""
    pause = TODAY - timedelta(days=10)
    await record(hass, pause, TODAY, {**WATTS, PANELS[1]: 0})
    old = {(pause - timedelta(days=n)).isoformat(): ";0,800,800,800" for n in (1, 2, 3)}
    hass_storage[KEY] = {
        "version": 1,
        "minor_version": 1,
        "key": KEY,
        "data": {"units": list(PANELS), "days": old},
    }
    hass.set_state(CoreState.starting)
    await set_up_while_starting(hass, config_entry)
    client = await hass_ws_client(hass)
    # What it knows is old, and it does not know better yet.
    assert await ask(client) == ([], 0, 4)

    await hass.async_start()
    await settle(hass)
    assert config_entry.runtime_data.history.days.day(YESTERDAY.isoformat()).panels
    needs, *counts = await ask(client)
    assert [(n["panel"], n["kind"], n["days"]) for n in needs] == [
        ("1.2", "nothing", 10)
    ]
    assert counts == [4, 4]
