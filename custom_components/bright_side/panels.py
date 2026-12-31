"""The panels of a surface: identity, sensor and label (ADR-0004).

A panel is stored as ``{"id", "entity_id", "label"}``. The ``id`` is in the
unique IDs of its entities and keys everything learned about it; the label is
given once and names it in entity names and attribute keys. Neither follows the
sensor: a renamed or replaced sensor only changes ``entity_id``.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from .const import CONF_PANEL_ENTITIES, CONF_PANELS

PANEL_ID = "id"
PANEL_ENTITY = "entity_id"
PANEL_LABEL = "label"

# Keys of the panel entities, after the ID of the panel (sensor.py).
PANEL_KEYS = ("shading", "performance")


def panels_of(data: Mapping[str, Any]) -> list[dict[str, str]]:
    """The panels of a surface's subentry data, in their order."""
    return [dict(panel) for panel in data.get(CONF_PANELS, ())]


def panel_unique_ids(subentry_id: str, panel_id: str) -> list[str]:
    """Unique IDs of the entities of one panel."""
    return [f"{subentry_id}_{panel_id}_{key}" for key in PANEL_KEYS]


def derived_labels(entities: Sequence[str]) -> dict[str, str]:
    """Name sensors by the part of their entity ID that differs.

    ``sensor.roof_panel_1_2_power`` and ``sensor.roof_panel_1_3_power`` become
    "2" and "3". Not unique on its own: ``sensor.p_2`` and ``sensor.p`` both
    become "2"; ``assign`` settles that.
    """
    parts = {p: p.split(".", 1)[-1].split("_") for p in entities}
    if len(entities) < 2:
        return dict.fromkeys(entities, "1")

    def shared(rows: Iterable[list[str]]) -> int:
        count = 0
        for column in zip(*rows, strict=False):
            if len(set(column)) > 1:
                break
            count += 1
        return count

    head = shared(parts.values())
    tail = shared([row[head:][::-1] for row in parts.values()])
    return {
        p: " ".join(row[head : len(row) - tail]) or str(index)
        for index, (p, row) in enumerate(parts.items(), start=1)
    }


def _free_label(wanted: str, taken: set[str]) -> str:
    if wanted not in taken:
        return wanted
    number = 1
    while str(number) in taken:
        number += 1
    return str(number)


def assign(
    current: Sequence[Mapping[str, str]],
    entities: Sequence[str],
    replaces: Mapping[str, str] | None = None,
    keyed_by_entity: bool = False,
) -> list[dict[str, str]]:
    """The panels after the sensors of a surface were chosen anew.

    A sensor already there keeps its panel. A new one takes over the panel of
    the sensor it ``replaces`` (new entity -> old entity), or becomes a new
    panel with a generated id and a label no other panel of the surface has.
    Labels of the panels that stay never change. ``keyed_by_entity`` is for
    the migration: the id of a new panel is then its entity ID.
    """
    by_entity = {p[PANEL_ENTITY]: dict(p) for p in current}
    replaces = replaces or {}
    kept = [by_entity[e] for e in entities if e in by_entity] + [
        by_entity[replaces[e]] for e in entities if replaces.get(e) in by_entity
    ]
    taken = {p[PANEL_LABEL] for p in kept}
    derived = derived_labels(list(entities))
    result: list[dict[str, str]] = []
    for entity in entities:
        if entity in by_entity:
            result.append(by_entity[entity])
        elif replaces.get(entity) in by_entity:
            result.append({**by_entity[replaces[entity]], PANEL_ENTITY: entity})
        else:
            label = _free_label(derived[entity], taken)
            taken.add(label)
            result.append(
                {
                    PANEL_ID: entity if keyed_by_entity else uuid.uuid4().hex,
                    PANEL_ENTITY: entity,
                    PANEL_LABEL: label,
                }
            )
    return result


def migrate_surface(data: Mapping[str, Any]) -> dict[str, Any] | None:
    """Turn a list of entity IDs (minor version 1) into panels; None if done.

    The id of such a panel is its old entity ID, which is what unique IDs, the
    learned shading, the monitor and the calibration were keyed by: all of it
    stays. The label is the one the panel had, made unique where two had the
    same.
    """
    if CONF_PANEL_ENTITIES not in data:
        return None
    migrated = {k: v for k, v in data.items() if k != CONF_PANEL_ENTITIES}
    migrated[CONF_PANELS] = assign(
        [], list(dict.fromkeys(data[CONF_PANEL_ENTITIES])), keyed_by_entity=True
    )
    return migrated
