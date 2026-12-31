# ADR-0007: MeteoSwiss is read through its integration

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

In Switzerland MeteoSwiss publishes a local forecast with global and diffuse
radiation. The
[MeteoSwiss integration](https://github.com/chriguschneider/hass-meteoswiss-weather)
already fetches it for a place the user chose. ADR-0005 says Bright Side does
not download MeteoSwiss data itself.

## Decision

**The user picks one weather entity of that integration.** The source is called
`meteoswiss`; the entity selector is filtered to `weather` entities of
`meteoswiss_weather`. Bright Side asks Home Assistant for its hourly forecast
with `weather.get_forecasts` (`type: hourly`, response only). That action
belongs to Home Assistant, returns data and changes nothing; it is the one
exception to "calls no service" in ADR-0002. No request to MeteoSwiss, no
location handed to anyone.

**What is read:** `datetime`, `radiation` and `diffuse_radiation` of every
entry, both in W/m². They are means of the hour that **ends** at `datetime`, so
an entry becomes the interval (`datetime` − 1 h, `datetime`).

**An hour is split into four quarters in proportion to the clear sky**, for
global and diffuse alike, and the mean of the hour is kept. Splitting this way
misses the real parts of an hour by 9.7 % (global) and 12.5 % (diffuse), a flat
hour by 12.9 and 14.4 % (`docs/validation.md`). The step is shared: it applies to every
interval longer than 15 minutes, whatever its source, and lives in
`engine/forecast.py`. An hour in which the clear sky delivers nothing stays
flat.

**No estimate of the diffuse part.** Entries without `diffuse_radiation` raise a
format error whose message says what to do: update the MeteoSwiss integration
and turn on its hourly forecast. As in ADR-0006, only missing values at the very
end shorten the forecast.

**Cadence and failure** are those of ADR-0006: hourly, retries after 5, 10, 20
and 40 minutes, the last forecast stays until it has run out. An entity that
is not there yet after a start of Home Assistant is a failure like any other.

**Attribution:** entities that show this forecast carry
`attribution: "Source: MeteoSwiss"`.

## Consequences

- Works only with a version of the MeteoSwiss integration that delivers
  `diffuse_radiation` (hass-meteoswiss-weather#318).
- Nobody has measured yet whether this forecast is better than Open-Meteo: past
  runs are not archived. The hit rate of Bright Side will tell, one source at a
  time.
- The forecast is for the place chosen in the MeteoSwiss integration, which may
  be a postal code and not the roof.

## Amendment 2026-12-30 (#52)

Home Assistant sets integrations up in any order, so after a restart the
weather entity is often not there yet and the forecast stayed unknown until
the first retry, 5 minutes later. Now a failed fetch while the entity has no
state or is `unavailable` also listens for the entity: its first state that is
neither missing, `unavailable` nor `unknown` starts one fetch right away,
which replaces the pending retry. The retries of ADR-0006 stay as the
fallback; a refresh in progress stops the listening, so there is never more
than one scheduled refresh and never two fetches at once. While Home Assistant
is starting, a missing entity is logged at debug; the first failure after the
start is a warning. `after_dependencies` alone would not do: it does not cover
an entity that comes late, or again after a reload of the MeteoSwiss
integration. Open-Meteo is unchanged. Decided by: owner (#52).
