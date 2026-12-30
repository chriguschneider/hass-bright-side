"""Sensors: the light, the facades, the surfaces, every panel and the forecast.

With a weather source, also how well the forecast fared (ADR-0009); with a
weather station, how far the light is off its readings (ADR-0010).
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from homeassistant.components.sensor import (
    RestoreSensor,
    SensorDeviceClass,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import (
    PERCENTAGE,
    EntityCategory,
    UnitOfEnergy,
    UnitOfIrradiance,
    UnitOfPower,
    UnitOfTime,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .const import CONF_PANELS, SUBENTRY_SURFACE
from .coordinator import (
    ForecastEnergy,
    IntegrationConfigEntry,
    IntegrationCoordinator,
    TwinData,
)
from .engine.calibration import Suggestion
from .engine.forecast import Energy, Outlook, Peak
from .engine.light import Light
from .engine.plant import PanelState, SurfaceState
from .engine.score import Error, HitRate
from .engine.station import Difference
from .entity import TwinEntity

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class TwinSensorDescription(SensorEntityDescription):
    """A sensor and how to read it from the update."""

    value: Callable[[TwinData], float | datetime | None]
    attributes: Callable[[TwinData], dict[str, Any]] | None = None
    # Keep the last value while there is nothing to compare (night, dull
    # light). "Unknown" every evening would look like a fault.
    hold: bool = False
    # Shows forecast data, which carries the attribution of its source.
    forecast: bool = False


def _irradiance(key: str, **kwargs: Any) -> TwinSensorDescription:
    return TwinSensorDescription(
        key=key,
        translation_key=key,
        device_class=SensorDeviceClass.IRRADIANCE,
        native_unit_of_measurement=UnitOfIrradiance.WATTS_PER_SQUARE_METER,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=0,
        **kwargs,
    )


def _percent(key: str, **kwargs: Any) -> TwinSensorDescription:
    return TwinSensorDescription(
        key=key,
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        **{"translation_key": key, "suggested_display_precision": 0, **kwargs},
    )


def _light(read: Callable[[Light], float | None]) -> Callable[[TwinData], Any]:
    return lambda d: read(d.plant.light) if d.plant.light else None


def _share(value: float | None) -> float | None:
    return None if value is None else round(value * 100, 1)


PLANT_SENSORS = (
    _irradiance(
        "direct_normal_irradiance",
        value=_light(lambda light: light.dni),
        attributes=lambda d: {
            "sun_elevation": round(d.plant.sun.elevation, 2),
            "sun_azimuth": round(d.plant.sun.azimuth, 2),
        },
    ),
    _irradiance("diffuse_horizontal_irradiance", value=_light(lambda x: x.dhi)),
    _irradiance(
        "global_horizontal_irradiance",
        value=_light(lambda x: x.ghi),
        # The forecast is of global and diffuse light; its age sits next to
        # the measured value.
        attributes=lambda d: (
            {"forecast_age": d.forecast_age} if d.forecast_source else {}
        ),
    ),
    _irradiance(
        "direct_horizontal_irradiance", value=_light(lambda x: x.direct_horizontal)
    ),
    _irradiance("clear_sky_dni", value=_light(lambda x: x.clear_sky_dni)),
    _percent(
        "clear_sky_index",
        value=_light(lambda x: _share(x.clear_sky_index)),
        hold=True,
    ),
    _irradiance("shading_threshold", value=lambda d: d.threshold),
    _percent(
        "model_error",
        value=lambda d: _share(d.plant.model_error),
        hold=True,
        entity_category=EntityCategory.DIAGNOSTIC,
    ),
    TwinSensorDescription(
        key="sunshine_today",
        translation_key="sunshine_today",
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.HOURS,
        state_class=SensorStateClass.TOTAL_INCREASING,
        suggested_display_precision=1,
        value=lambda d: round(d.sunshine_today.total_seconds() / 3600, 3),
    ),
)


def _station_difference(day: str) -> TwinSensorDescription:
    """The light against the station over one local day (ADR-0010)."""

    def read(d: TwinData) -> Difference:
        return getattr(d.station, day) if d.station else Difference()

    return _percent(
        f"station_difference_{day}",
        value=lambda d: _share(read(d).share),
        attributes=lambda d: {"hours": read(d).hours},
        suggested_display_precision=1,
    )


STATION_SENSORS = tuple(_station_difference(day) for day in ("today", "yesterday"))


# Which day of the forecast, by the field of ForecastEnergy.
FORECAST_DAYS = ("today", "remaining_today", "tomorrow")


# Days that carry the power curve and the cautious value (issue #12).
CURVE_DAYS = ("today", "tomorrow")


def _forecast_energy(
    key: str,
    surface: str | None = None,
    panels: dict[str, str] | None = None,
) -> TwinSensorDescription:
    """Expected energy of one day in kWh, from the Wh of the engine.

    ``surface`` None is the whole plant, the sum of its surfaces.
    """

    def part(values: dict[str, float]) -> float:
        if surface is None:
            return sum(values.values())
        return values.get(surface, 0.0)

    def energy(d: TwinData) -> Energy | None:
        days: ForecastEnergy | None = d.forecast_energy
        return None if days is None else getattr(days, key)

    def value(d: TwinData) -> float | None:
        return None if (e := energy(d)) is None else part(e.surfaces) / 1000

    def error(d: TwinData) -> Error | None:
        if d.score is None:
            return None
        return d.score.plant if surface is None else d.score.surfaces.get(surface)

    def attributes(d: TwinData) -> dict[str, Any]:
        result: dict[str, Any] = {}
        e = energy(d)
        if panels:
            # Panels get no entities of their own: a surface of twenty panels
            # would add sixty forecast sensors nobody asked for.
            result["panels"] = {
                label: None if e is None else round(e.panels[p] / 1000, 3)
                for p, label in panels.items()
            }
        if key in CURVE_DAYS:
            days: ForecastEnergy | None = d.forecast_energy
            curve = {} if days is None else getattr(days, f"{key}_curve")
            result["watts"] = {
                dt_util.as_local(at).isoformat(): round(part(power))
                for at, power in curve.items()
            }
            err = error(d)
            factor = None if err is None else err.cautious
            result["cautious"] = (
                None
                if e is None or factor is None
                else round(part(e.surfaces) * factor / 1000, 3)
            )
            result["cautious_reached"] = (
                None if factor is None or err is None else _share(err.reached)
            )
        return result

    return TwinSensorDescription(
        key=f"forecast_energy_{key}",
        translation_key=f"forecast_energy_{key}",
        device_class=SensorDeviceClass.ENERGY,
        native_unit_of_measurement=UnitOfEnergy.KILO_WATT_HOUR,
        suggested_display_precision=2,
        value=value,
        attributes=attributes if panels or key in CURVE_DAYS else None,
        forecast=True,
    )


PLANT_FORECAST_SENSORS = tuple(_forecast_energy(day) for day in FORECAST_DAYS)


def _surface_forecast_sensors(
    surface: str, panels: dict[str, str]
) -> tuple[TwinSensorDescription, ...]:
    return tuple(_forecast_energy(day, surface, panels) for day in FORECAST_DAYS)


def _error_sensors(
    read: Callable[[TwinData], Error | None], plant: bool = False
) -> tuple[TwinSensorDescription, ...]:
    """Error of the forecast yield, yesterday and over the last 30 days."""

    def yesterday_attributes(d: TwinData) -> dict[str, Any]:
        return {"left_out": d.score.yesterday_left_out if d.score else None}

    def window_attributes(d: TwinData) -> dict[str, Any]:
        error = read(d)
        attributes: dict[str, Any] = {
            "bias": None if error is None else _share(error.bias)
        }
        if plant:
            score = d.score
            attributes |= {
                "days": score.days if score else 0,
                "curtailed_days": score.curtailed if score else 0,
                "missing_days": score.missing if score else 0,
            }
        return attributes

    return (
        _percent(
            "forecast_error_yesterday",
            value=lambda d: None if (e := read(d)) is None else _share(e.yesterday),
            attributes=yesterday_attributes if plant else None,
        ),
        _percent(
            "forecast_error_30_days",
            value=lambda d: None if (e := read(d)) is None else _share(e.window),
            attributes=window_attributes,
        ),
    )


PLANT_SCORE_SENSORS = _error_sensors(
    lambda d: d.score.plant if d.score else None, plant=True
)


def _surface_score_sensors(surface: str) -> tuple[TwinSensorDescription, ...]:
    return _error_sensors(
        lambda d: d.score.surfaces.get(surface) if d.score else None
    )


def _facade_score_sensors(facade: str) -> tuple[TwinSensorDescription, ...]:
    def read(d: TwinData) -> HitRate:
        return (d.score.facades.get(facade) if d.score else None) or HitRate()

    return (
        _percent(
            "sun_forecast_hit_rate",
            value=lambda d: _share(read(d).rate),
            attributes=lambda d: {
                "hits": read(d).hits,
                "missed": read(d).missed,
                "in_vain": read(d).in_vain,
                "quiet": read(d).quiet,
            },
        ),
    )


def _facade_outlook_sensors(facade: str) -> tuple[TwinSensorDescription, ...]:
    """The direct sun the forecast expects on a facade (ADR-0003)."""

    def read(d: TwinData) -> Outlook | None:
        return d.outlook.get(facade)

    def peak(key: str) -> TwinSensorDescription:
        def of(d: TwinData) -> Peak | None:
            return getattr(read(d), key, None)

        return TwinSensorDescription(
            key=f"facade_{key}",
            translation_key=f"facade_{key}",
            device_class=SensorDeviceClass.IRRADIANCE,
            native_unit_of_measurement=UnitOfIrradiance.WATTS_PER_SQUARE_METER,
            suggested_display_precision=0,
            value=lambda d: None if (p := of(d)) is None else p.value,
            attributes=lambda d: {
                "at": None if (p := of(d)) is None else p.at.isoformat()
            },
            forecast=True,
        )

    return (
        TwinSensorDescription(
            key="facade_next_hours",
            translation_key="facade_next_hours",
            device_class=SensorDeviceClass.IRRADIANCE,
            native_unit_of_measurement=UnitOfIrradiance.WATTS_PER_SQUARE_METER,
            suggested_display_precision=0,
            value=lambda d: None if (o := read(d)) is None else o.next_hours,
            forecast=True,
        ),
        TwinSensorDescription(
            key="facade_sun_expected_at",
            translation_key="facade_sun_expected_at",
            device_class=SensorDeviceClass.TIMESTAMP,
            value=lambda d: None if (o := read(d)) is None else o.first_sun,
            forecast=True,
        ),
        peak("peak_today"),
        peak("peak_tomorrow"),
    )


def _facade_sensors(facade: str) -> tuple[TwinSensorDescription, ...]:
    return (
        _irradiance("facade_irradiance", value=lambda d: d.plant.facades.get(facade)),
    )


def _surface_sensors(surface: str) -> tuple[TwinSensorDescription, ...]:
    def read(attribute: str) -> Callable[[TwinData], float | None]:
        return lambda d: getattr(
            d.plant.surfaces.get(surface, SurfaceState(None)), attribute
        )

    performance = read("performance")

    def suggestion(d: TwinData) -> Suggestion:
        return d.efficiency.get(surface) or Suggestion(None, 0)

    return (
        _irradiance("surface_irradiance", value=read("irradiance")),
        TwinSensorDescription(
            key="expected_power",
            translation_key="expected_power",
            device_class=SensorDeviceClass.POWER,
            native_unit_of_measurement=UnitOfPower.WATT,
            state_class=SensorStateClass.MEASUREMENT,
            suggested_display_precision=0,
            value=read("expected_power"),
        ),
        _percent("performance", value=lambda d: _share(performance(d)), hold=True),
        # Compared by the user with the efficiency set in the surface; a
        # suggestion only, nothing applies it (#18).
        _percent(
            "suggested_efficiency",
            value=lambda d: _share(suggestion(d).efficiency),
            attributes=lambda d: {"clear_hours": suggestion(d).hours},
            suggested_display_precision=1,
            entity_category=EntityCategory.DIAGNOSTIC,
        ),
    )


def _panel_sensors(panel: str, label: str) -> tuple[TwinSensorDescription, ...]:
    def read(d: TwinData) -> PanelState:
        return d.plant.panels.get(panel, PanelState())

    placeholders = {"panel": label}
    return (
        _percent(
            f"{panel}_shading",
            translation_key="panel_shading",
            translation_placeholders=placeholders,
            value=lambda d: _share(read(d).shading),
            attributes=lambda d: {"learned": read(d).learned},
        ),
        _percent(
            f"{panel}_performance",
            translation_key="panel_performance",
            translation_placeholders=placeholders,
            value=lambda d: _share(read(d).performance),
            hold=True,
            entity_category=EntityCategory.DIAGNOSTIC,
        ),
    )


def _whole_surface_sensors(surface: str) -> tuple[TwinSensorDescription, ...]:
    """A surface without panel readings is calculated as one panel."""

    def read(d: TwinData) -> PanelState:
        return d.plant.panels.get(surface, PanelState())

    return (
        _percent(
            "shading",
            translation_key="surface_shading",
            value=lambda d: _share(read(d).shading),
            attributes=lambda d: {"learned": read(d).learned},
        ),
    )


def panel_labels(panels: Sequence[str]) -> dict[str, str]:
    """Name the panels by the part of their entity ID that differs.

    ``sensor.roof_panel_1_2_power`` and ``sensor.roof_panel_1_3_power`` become
    "2" and "3".
    """
    parts = {p: p.split(".", 1)[-1].split("_") for p in panels}
    if len(panels) < 2:
        return dict.fromkeys(panels, "1")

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


async def async_setup_entry(
    hass: HomeAssistant,
    entry: IntegrationConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up the sensors."""
    coordinator = entry.runtime_data.coordinator
    with_forecast = coordinator.forecast is not None
    plant = PLANT_SENSORS + (
        PLANT_FORECAST_SENSORS + PLANT_SCORE_SENSORS if with_forecast else ()
    )
    if coordinator.station is not None:
        plant += STATION_SENSORS
    async_add_entities(TwinSensor(coordinator, d) for d in plant)
    for subentry in entry.subentries.values():
        descriptions = _descriptions(subentry, with_forecast)
        async_add_entities(
            (TwinSensor(coordinator, d, subentry) for d in descriptions),
            config_subentry_id=subentry.subentry_id,
        )


def _descriptions(
    subentry: ConfigSubentry, with_forecast: bool
) -> list[TwinSensorDescription]:
    if subentry.subentry_type != SUBENTRY_SURFACE:
        result = list(_facade_sensors(subentry.subentry_id))
        if with_forecast:
            result.extend(_facade_outlook_sensors(subentry.subentry_id))
            result.extend(_facade_score_sensors(subentry.subentry_id))
        return result
    result = list(_surface_sensors(subentry.subentry_id))
    panels = subentry.data.get(CONF_PANELS, ())
    labels = panel_labels(panels)
    if with_forecast:
        result.extend(_surface_forecast_sensors(subentry.subentry_id, labels))
        result.extend(_surface_score_sensors(subentry.subentry_id))
    if not panels:
        result.extend(_whole_surface_sensors(subentry.subentry_id))
    for panel, label in labels.items():
        result.extend(_panel_sensors(panel, label))
    return result


class TwinSensor(TwinEntity, RestoreSensor):
    """A value calculated by the twin."""

    entity_description: TwinSensorDescription
    # A hundred quarter hours, rewritten at every update, would fill the
    # database with a curve that is outdated an hour later.
    _unrecorded_attributes = frozenset({"watts"})

    def __init__(
        self,
        coordinator: IntegrationCoordinator,
        description: TwinSensorDescription,
        subentry: ConfigSubentry | None = None,
    ) -> None:
        super().__init__(coordinator, description, subentry)
        if description.translation_placeholders:
            self._attr_translation_placeholders = description.translation_placeholders
        if description.forecast and coordinator.forecast is not None:
            self._attr_attribution = coordinator.forecast.attribution

    async def async_added_to_hass(self) -> None:
        """Restore a held value, then show the current one."""
        await super().async_added_to_hass()
        if self.entity_description.hold and (
            last := await self.async_get_last_sensor_data()
        ):
            self._attr_native_value = last.native_value
        self._read()

    @callback
    def _handle_coordinator_update(self) -> None:
        self._read()
        super()._handle_coordinator_update()

    @callback
    def _read(self) -> None:
        description, data = self.entity_description, self.coordinator.data
        value = description.value(data)
        if value is not None or not description.hold:
            self._attr_native_value = (
                round(value, 3) if isinstance(value, float | int) else value
            )
        if description.attributes is not None:
            self._attr_extra_state_attributes = description.attributes(data)
