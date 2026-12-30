# ADR-0008: Forecast energy as sensors and for the Energy dashboard

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

`engine/forecast.py` turns a weather forecast into the mean power of every
panel per interval (ADR-0004, #10). Users need that as energy of a day, and
Home Assistant's Energy dashboard can show a production forecast of any
integration that offers one (#11). This adds sensors and a public interface
towards Home Assistant.

## Decision

**Sensors, only while a weather source is chosen.** The plant and every surface
get *Forecast energy today*, *remaining today* and *tomorrow* in kWh (device
class `energy`, no state class: a forecast is not a meter). The plant is the
sum of the surfaces, a surface the sum of its panels.

**Panels get no forecast entities.** Their values are the attribute `panels`
of the surface sensors, keyed like the panel sensors. Three entities per panel
would multiply the entity count of a plant with optimizers.

**Days are local days.** *Remaining today* counts from now: a step that has
begun counts with its rest. It is 0 after sunset.

**A gap is unknown, not 0** (ADR-0006): a day whose daylight the forecast does
not fully cover is unknown. A gap while the sun is below the horizon counts as
0, because it is: a forecast that starts at midnight UTC misses the first hour
of a local day in Central Europe, at night. When a new forecast starts later
than the last one, the last day of the old one is kept so the morning of the
local day is not lost.

**Energy dashboard:** `energy.py` provides `async_get_solar_forecast`, which
returns `{"wh_hours": {start of the hour in ISO 8601: Wh}}` for the whole plant,
the format of `SolarForecastType` in
`homeassistant/components/energy/types.py`. It returns `None` while there is no
forecast that has not run out.

**Attribution:** every forecast sensor carries the attribution of its source.

**Calculated on the loop, hourly.** The steps are recalculated after every
refresh of the forecast, where the measurement also writes the shading maps;
a few hundred steps take milliseconds. The days are summed at every update of
the measurement.

## Consequences

- The forecast is not yet corrected by the measurement.
- The learned shading enters the forecast with an hour's delay at most.
- A dashboard that wants a single panel reads the attribute, or a template
  sensor.

## Amendment 2026-12-30 (#13)

The forecast is now corrected by the measurement (`engine/nowcast.py`, figures
in `docs/validation.md`). The steps of the source are still calculated after
every refresh; at every update of the measurement, the intervals of the next
six hours are calculated again from the corrected radiation and replace those
steps. That is a few dozen steps, on the loop like before. The sensors and the
Energy dashboard show the corrected forecast. Decided by: owner (#13).
