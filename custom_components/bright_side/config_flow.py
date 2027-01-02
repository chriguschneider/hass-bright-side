"""Config flow: the plant, then its surfaces and facades as subentries."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentryFlow,
    OptionsFlow,
    SubentryFlowResult,
)
from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    CONF_NAME,
    Platform,
    UnitOfIrradiance,
    UnitOfPower,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.selector import (
    BooleanSelector,
    EntitySelector,
    EntitySelectorConfig,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    SelectOptionDict,
    SelectSelector,
    SelectSelectorConfig,
    TextSelector,
    TextSelectorConfig,
)

from .const import (
    CONF_AZIMUTH,
    CONF_BATTERY_SOC,
    CONF_EFFICIENCY,
    CONF_FORECAST_SOURCE,
    CONF_HORIZON,
    CONF_INVERTER_OUTPUT,
    CONF_NO_HUMOUR,
    CONF_PANEL_ENTITIES,
    CONF_PANELS,
    CONF_PEAK_POWER,
    CONF_POWER,
    CONF_PV_INPUT,
    CONF_SEASON,
    CONF_SIDEBAR,
    CONF_STATION,
    CONF_STATION_CADENCE,
    CONF_SUMMER_STATES,
    CONF_TEMPERATURE,
    CONF_TILT,
    CONF_UPDATE_INTERVAL,
    CONF_USED_FOR_LIGHT,
    CONF_WEATHER_ENTITY,
    DEFAULT_UPDATE_INTERVAL,
    DOMAIN,
    FORECAST_SOURCES,
    MAX_UPDATE_INTERVAL,
    MIN_PEAK_POWER,
    MIN_UPDATE_INTERVAL,
    SOURCE_METEOSWISS,
    SOURCE_NONE,
    STATION_CADENCES,
    STATION_SEVERAL,
    SUBENTRY_FACADE,
    SUBENTRY_SURFACE,
)
from .engine.horizon import HorizonError, parse_horizon
from .panels import (
    PANEL_ENTITY,
    PANEL_ID,
    PANEL_LABEL,
    assign,
    panel_unique_ids,
    panels_of,
)
from .sources.meteoswiss import INTEGRATION as METEOSWISS_INTEGRATION

_CURTAILMENT = (CONF_BATTERY_SOC, CONF_PV_INPUT, CONF_INVERTER_OUTPUT)

# Answer in the replace step: the sensor is a panel of its own.
NEW_PANEL = "new"


def _sensor(device_class: SensorDeviceClass, multiple: bool = False) -> EntitySelector:
    return EntitySelector(
        EntitySelectorConfig(
            domain=Platform.SENSOR, device_class=device_class, multiple=multiple
        )
    )


# Without a device class: several inverter integrations report the state of
# charge as a plain percentage, and the form would hide exactly that sensor.
_BATTERY = EntitySelector(EntitySelectorConfig(domain=Platform.SENSOR))


def _number(low: float, high: float, unit: str, step: float = 1) -> NumberSelector:
    return NumberSelector(
        NumberSelectorConfig(
            min=low,
            max=high,
            step=step,
            unit_of_measurement=unit,
            mode=NumberSelectorMode.BOX,
        )
    )


PLANT_FIELDS: dict[vol.Marker, Any] = {
    vol.Optional(CONF_TEMPERATURE): _sensor(SensorDeviceClass.TEMPERATURE),
    vol.Optional(CONF_BATTERY_SOC): _BATTERY,
    vol.Optional(CONF_PV_INPUT): _sensor(SensorDeviceClass.POWER),
    vol.Optional(CONF_INVERTER_OUTPUT): _sensor(SensorDeviceClass.POWER),
    vol.Optional(CONF_SEASON): EntitySelector(),
    vol.Optional(CONF_SUMMER_STATES): TextSelector(TextSelectorConfig(multiple=True)),
    # Compared, never used for the light (ADR-0010).
    vol.Optional(CONF_STATION): _sensor(SensorDeviceClass.IRRADIANCE),
    vol.Required(CONF_STATION_CADENCE, default=STATION_SEVERAL): SelectSelector(
        SelectSelectorConfig(
            options=list(STATION_CADENCES), translation_key=CONF_STATION_CADENCE
        )
    ),
}
# A new plant is asked about the page, and gets it unless somebody says no. In
# the options it counts as off where it was never set (ADR-0012).
USER_SCHEMA = vol.Schema(
    {**PLANT_FIELDS, vol.Required(CONF_SIDEBAR, default=True): BooleanSelector()}
)
OPTIONS_SCHEMA = vol.Schema(
    {
        **PLANT_FIELDS,
        vol.Required(CONF_UPDATE_INTERVAL, default=DEFAULT_UPDATE_INTERVAL): vol.All(
            _number(MIN_UPDATE_INTERVAL, MAX_UPDATE_INTERVAL, "min"), vol.Coerce(int)
        ),
        # The form text says what leaves Home Assistant (ADR-0006).
        vol.Required(CONF_FORECAST_SOURCE, default=SOURCE_NONE): SelectSelector(
            SelectSelectorConfig(
                options=list(FORECAST_SOURCES),
                translation_key=CONF_FORECAST_SOURCE,
            )
        ),
        vol.Required(CONF_SIDEBAR, default=False): BooleanSelector(),
        vol.Required(CONF_NO_HUMOUR, default=False): BooleanSelector(),
    }
)
# Only weather entities of the MeteoSwiss integration (ADR-0007).
METEOSWISS_SCHEMA = vol.Schema(
    {
        vol.Required(CONF_WEATHER_ENTITY): EntitySelector(
            EntitySelectorConfig(
                domain=Platform.WEATHER, integration=METEOSWISS_INTEGRATION
            )
        ),
    }
)
SURFACE_SCHEMA = vol.Schema(
    {
        vol.Required(CONF_NAME): TextSelector(),
        vol.Required(CONF_AZIMUTH): _number(0, 360, "°"),
        vol.Required(CONF_TILT): _number(0, 90, "°"),
        vol.Required(CONF_PEAK_POWER): _number(1, 1_000_000, UnitOfPower.WATT),
        # Panels first: calculating every panel is the default (ADR-0004).
        vol.Optional(CONF_PANEL_ENTITIES): _sensor(
            SensorDeviceClass.POWER, multiple=True
        ),
        vol.Optional(CONF_POWER): _sensor(SensorDeviceClass.POWER),
        vol.Required(CONF_EFFICIENCY, default=90): _number(50, 110, "%", 0.1),
        vol.Required(CONF_USED_FOR_LIGHT, default=True): BooleanSelector(),
        vol.Optional(CONF_HORIZON): TextSelector(TextSelectorConfig(multiline=True)),
    }
)
FACADE_SCHEMA = vol.Schema(
    {
        vol.Required(CONF_NAME): TextSelector(),
        vol.Required(CONF_AZIMUTH): _number(0, 360, "°"),
        vol.Required(CONF_TILT, default=90): _number(0, 90, "°"),
    }
)


def _plant_errors(user_input: dict[str, Any]) -> dict[str, str]:
    given = [key for key in _CURTAILMENT if user_input.get(key)]
    if given and len(given) < len(_CURTAILMENT):
        return {"base": "curtailment_incomplete"}
    if user_input.get(CONF_SEASON) and not user_input.get(CONF_SUMMER_STATES):
        return {CONF_SUMMER_STATES: "summer_states_missing"}
    return {}


def _station_errors(
    hass: HomeAssistant, user_input: dict[str, Any], stored: str | None = None
) -> dict[str, str]:
    """A station that is chosen has to measure in W/m² (ADR-0010).

    The selector only filters what its own list shows. A station that is
    already ``stored`` must not keep anybody from changing another option.
    """
    station = user_input.get(CONF_STATION)
    if station in (None, stored) or (state := hass.states.get(station)) is None:
        return {}
    unit = state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
    if unit in (None, UnitOfIrradiance.WATTS_PER_SQUARE_METER):
        return {}
    return {CONF_STATION: "station_unit"}


def _surface_errors(user_input: dict[str, Any]) -> tuple[dict[str, str], str]:
    """Return the errors and the offending horizon line."""
    if user_input.get(CONF_PEAK_POWER, 0) < MIN_PEAK_POWER:
        return {CONF_PEAK_POWER: "peak_power_too_small"}, ""
    if not user_input.get(CONF_POWER) and not user_input.get(CONF_PANEL_ENTITIES):
        return {"base": "no_power"}, ""
    try:
        parse_horizon(user_input.get(CONF_HORIZON))
    except HorizonError as err:
        return {CONF_HORIZON: "horizon_invalid"}, str(err)
    return {}, ""


class IntegrationConfigFlow(ConfigFlow, domain=DOMAIN):
    """Set up the plant. The location comes from Home Assistant."""

    VERSION = 1
    # 2: panels with an id and a label (panels.py, async_migrate_entry).
    # 3: labels with the whole number of the sensor.
    MINOR_VERSION = 3

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the optional sensors of the plant."""
        errors: dict[str, str] = {}
        if user_input is not None and not (
            errors := _plant_errors(user_input)
            or _station_errors(self.hass, user_input)
        ):
            return self.async_create_entry(
                title="Bright Side", data={}, options=user_input
            )
        return self.async_show_form(
            step_id="user",
            data_schema=self.add_suggested_values_to_schema(USER_SCHEMA, user_input),
            errors=errors,
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Return the options flow."""
        return IntegrationOptionsFlow()

    @classmethod
    @callback
    def async_get_supported_subentry_types(
        cls, config_entry: ConfigEntry
    ) -> dict[str, type[ConfigSubentryFlow]]:
        """Surfaces measure light, facades receive it."""
        return {SUBENTRY_SURFACE: SurfaceFlow, SUBENTRY_FACADE: FacadeFlow}


class IntegrationOptionsFlow(OptionsFlow):
    """Change options after setup; the update listener reloads the entry."""

    def __init__(self) -> None:
        """Hold the first step while the weather entity is asked for."""
        self._options: dict[str, Any] = {}

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Show and store the options."""
        errors: dict[str, str] = {}
        stored = self.config_entry.options.get(CONF_STATION)
        if user_input is not None and not (
            errors := _plant_errors(user_input)
            or _station_errors(self.hass, user_input, stored)
        ):
            # Another source drops the weather entity: it is not in this form.
            if user_input.get(CONF_FORECAST_SOURCE) == SOURCE_METEOSWISS:
                self._options = user_input
                return await self.async_step_meteoswiss()
            return self.async_create_entry(data=user_input)
        return self.async_show_form(
            step_id="init",
            data_schema=self.add_suggested_values_to_schema(
                OPTIONS_SCHEMA, user_input or self.config_entry.options
            ),
            errors=errors,
        )

    async def async_step_meteoswiss(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask which weather entity of the MeteoSwiss integration to read."""
        if user_input is not None:
            return self.async_create_entry(data={**self._options, **user_input})
        return self.async_show_form(
            step_id="meteoswiss",
            data_schema=self.add_suggested_values_to_schema(
                METEOSWISS_SCHEMA, self.config_entry.options
            ),
        )


class _PlaneFlow(ConfigSubentryFlow):
    """Add and change one plane; the name becomes the subentry title."""

    schema: vol.Schema

    def validate(self, user_input: dict[str, Any]) -> tuple[dict[str, str], str]:
        """Return form errors and a detail for the message."""
        return {}, ""

    def finish(self, step: str, data: dict[str, Any]) -> SubentryFlowResult:
        """Store the plane; the name becomes the title."""
        title = data.pop(CONF_NAME)
        if step == "user":
            return self.async_create_entry(title=title, data=data)
        return self.async_update_and_abort(
            self._get_entry(),
            self._get_reconfigure_subentry(),
            title=title,
            data=data,
        )

    def current(self) -> dict[str, Any]:
        """What the form shows of the plane that is changed."""
        subentry = self._get_reconfigure_subentry()
        return {CONF_NAME: subentry.title, **subentry.data}

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Add a plane."""
        return self._step("user", user_input, user_input)

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Change a plane."""
        return self._step("reconfigure", user_input, user_input or self.current())

    def _step(
        self,
        step: str,
        user_input: dict[str, Any] | None,
        shown: dict[str, Any] | None,
    ) -> SubentryFlowResult:
        errors: dict[str, str] = {}
        detail = ""
        if user_input is not None:
            errors, detail = self.validate(user_input)
            if not errors:
                return self.finish(step, dict(user_input))
        return self.async_show_form(
            step_id=step,
            data_schema=self.add_suggested_values_to_schema(self.schema, shown),
            errors=errors,
            description_placeholders={"detail": detail},
        )


class SurfaceFlow(_PlaneFlow):
    """Panels with the same orientation."""

    schema = SURFACE_SCHEMA

    def __init__(self) -> None:
        """Hold the form while the replace step asks about new sensors."""
        super().__init__()
        self._data: dict[str, Any] = {}
        self._added: list[str] = []
        self._removed: list[str] = []

    def validate(self, user_input: dict[str, Any]) -> tuple[dict[str, str], str]:
        """A surface needs a measurement and a readable horizon.

        A panel belongs to one surface: its readings would count twice.
        """
        errors, detail = _surface_errors(user_input)
        if errors:
            return errors, detail
        own = (
            self._get_reconfigure_subentry().subentry_id
            if self.source == "reconfigure"
            else None
        )
        used = {
            p[PANEL_ENTITY]: subentry.title
            for subentry in self._get_entry().subentries.values()
            if subentry.subentry_id != own
            for p in panels_of(subentry.data)
        }
        for entity in user_input.get(CONF_PANEL_ENTITIES, ()):
            if entity in used:
                return {CONF_PANEL_ENTITIES: "panel_in_use"}, (
                    f"{entity} ({used[entity]})"
                )
        return {}, ""

    def current(self) -> dict[str, Any]:
        """The form chooses sensors; the panels behind them are kept."""
        shown = super().current()
        panels = panels_of(shown)
        shown.pop(CONF_PANELS, None)
        shown[CONF_PANEL_ENTITIES] = [p[PANEL_ENTITY] for p in panels]
        return shown

    def finish(self, step: str, data: dict[str, Any]) -> SubentryFlowResult:
        """Turn the chosen sensors into panels, asking about replaced ones."""
        entities = list(dict.fromkeys(data.pop(CONF_PANEL_ENTITIES, ())))
        before = (
            panels_of(self._get_reconfigure_subentry().data)
            if step == "reconfigure"
            else []
        )
        known = [p[PANEL_ENTITY] for p in before]
        self._data = {**data, CONF_PANEL_ENTITIES: entities}
        self._added = [e for e in entities if e not in known]
        self._removed = [e for e in known if e not in entities]
        if self._added and self._removed:
            return self.async_show_form(
                step_id="replace", data_schema=self._replace_schema()
            )
        return self._store({})

    def _replace_schema(self) -> vol.Schema:
        labels = {
            p[PANEL_ENTITY]: p[PANEL_LABEL]
            for p in panels_of(self._get_reconfigure_subentry().data)
        }
        options = [
            SelectOptionDict(value=NEW_PANEL, label=NEW_PANEL),
            *(
                SelectOptionDict(value=e, label=f"{labels[e]}: {e}")
                for e in self._removed
            ),
        ]
        selector = SelectSelector(
            SelectSelectorConfig(options=options, translation_key="replaces")
        )
        return vol.Schema(
            {vol.Required(e, default=NEW_PANEL): selector for e in self._added}
        )

    async def async_step_replace(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Ask for every new sensor whether it replaces a removed one."""
        errors: dict[str, str] = {}
        if user_input is not None:
            replaces = {
                new: old for new, old in user_input.items() if old != NEW_PANEL
            }
            if len(set(replaces.values())) < len(replaces):
                errors["base"] = "replaced_twice"
            else:
                return self._store(replaces)
        return self.async_show_form(
            step_id="replace",
            data_schema=self.add_suggested_values_to_schema(
                self._replace_schema(), user_input
            ),
            errors=errors,
        )

    def _store(self, replaces: dict[str, str]) -> SubentryFlowResult:
        """Store the panels; entities of a panel that is gone go with it."""
        data = dict(self._data)
        entities = data.pop(CONF_PANEL_ENTITIES)
        if self.source != "reconfigure":
            return super().finish("user", {**data, CONF_PANELS: assign([], entities)})
        subentry = self._get_reconfigure_subentry()
        before = panels_of(subentry.data)
        panels = assign(before, entities, replaces)
        kept = {p[PANEL_ID] for p in panels}
        registry = er.async_get(self.hass)
        for panel in before:
            if panel[PANEL_ID] in kept:
                continue
            for unique_id in panel_unique_ids(subentry.subentry_id, panel[PANEL_ID]):
                if entity_id := registry.async_get_entity_id(
                    Platform.SENSOR, DOMAIN, unique_id
                ):
                    registry.async_remove(entity_id)
        return super().finish("reconfigure", {**data, CONF_PANELS: panels})


class FacadeFlow(_PlaneFlow):
    """A wall, window or roof window without panels."""

    schema = FACADE_SCHEMA
