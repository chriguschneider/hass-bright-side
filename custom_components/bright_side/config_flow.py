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
from homeassistant.const import CONF_NAME, Platform, UnitOfPower
from homeassistant.core import callback
from homeassistant.helpers.selector import (
    BooleanSelector,
    EntitySelector,
    EntitySelectorConfig,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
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
    CONF_PANELS,
    CONF_PEAK_POWER,
    CONF_POWER,
    CONF_PV_INPUT,
    CONF_SEASON,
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
    MIN_UPDATE_INTERVAL,
    SOURCE_METEOSWISS,
    SOURCE_NONE,
    STATION_CADENCES,
    STATION_SEVERAL,
    SUBENTRY_FACADE,
    SUBENTRY_SURFACE,
)
from .engine.horizon import HorizonError, parse_horizon
from .sources.meteoswiss import INTEGRATION as METEOSWISS_INTEGRATION

_CURTAILMENT = (CONF_BATTERY_SOC, CONF_PV_INPUT, CONF_INVERTER_OUTPUT)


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
PLANT_SCHEMA = vol.Schema(PLANT_FIELDS)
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
        vol.Optional(CONF_PANELS): _sensor(SensorDeviceClass.POWER, multiple=True),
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


def _surface_errors(user_input: dict[str, Any]) -> tuple[dict[str, str], str]:
    """Return the errors and the offending horizon line."""
    if not user_input.get(CONF_POWER) and not user_input.get(CONF_PANELS):
        return {"base": "no_power"}, ""
    try:
        parse_horizon(user_input.get(CONF_HORIZON))
    except HorizonError as err:
        return {CONF_HORIZON: "horizon_invalid"}, str(err)
    return {}, ""


class IntegrationConfigFlow(ConfigFlow, domain=DOMAIN):
    """Set up the plant. The location comes from Home Assistant."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the optional sensors of the plant."""
        errors: dict[str, str] = {}
        if user_input is not None and not (errors := _plant_errors(user_input)):
            return self.async_create_entry(
                title="Bright Side", data={}, options=user_input
            )
        return self.async_show_form(
            step_id="user",
            data_schema=self.add_suggested_values_to_schema(PLANT_SCHEMA, user_input),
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
        if user_input is not None and not (errors := _plant_errors(user_input)):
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

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Add a plane."""
        return self._step("user", user_input, user_input)

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Change a plane."""
        subentry = self._get_reconfigure_subentry()
        current = {CONF_NAME: subentry.title, **subentry.data}
        return self._step("reconfigure", user_input, user_input or current)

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
                data = dict(user_input)
                title = data.pop(CONF_NAME)
                if step == "user":
                    return self.async_create_entry(title=title, data=data)
                return self.async_update_and_abort(
                    self._get_entry(),
                    self._get_reconfigure_subentry(),
                    title=title,
                    data=data,
                )
        return self.async_show_form(
            step_id=step,
            data_schema=self.add_suggested_values_to_schema(self.schema, shown),
            errors=errors,
            description_placeholders={"detail": detail},
        )


class SurfaceFlow(_PlaneFlow):
    """Panels with the same orientation."""

    schema = SURFACE_SCHEMA

    def validate(self, user_input: dict[str, Any]) -> tuple[dict[str, str], str]:
        """A surface needs a measurement and a readable horizon."""
        return _surface_errors(user_input)


class FacadeFlow(_PlaneFlow):
    """A wall, window or roof window without panels."""

    schema = FACADE_SCHEMA
