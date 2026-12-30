# Upstream facts

Measured facts about every external system this repo talks to: endpoints,
file formats, units, update cadence, limits, quirks. Agents read this file
before they touch anything that depends on an upstream, and every lookup
table or constant in the code cites a line here, a URL or a fixture.

Write what you **measured**, with the date and how (command, file), not what
a documentation page promises. When the upstream changes, add a dated entry
instead of rewriting history.

## Panel and inverter sensors in Home Assistant

- **What:** any `sensor` with device class `power`, in any power unit.
- **Cadence:** optimizers behind a Huawei inverter report about every five
  minutes, all panels within a few seconds (measured 2026-12). The coordinator
  waits for the burst to end before it calculates.
- **Quirks:** some integrations report 0 W instead of `unavailable` for a
  silent panel, and template sums count down to 0 W within milliseconds while
  Home Assistant reloads. Daylight without any power is therefore treated as
  missing data.

## MeteoSwiss (planned source, ADR-0005)

- **Station data (SMN, hourly):** the timestamp names the **end** of the hour.
  Measured 2026-12 by shifting it against a plant's own light: correlation
  0.976 with the end, 0.905 with the start.
- **Local forecast:** offers global (`gre000h0`) and diffuse (`ods000h0`)
  radiation per hour. Whether its timestamp names the start or the end of the
  hour is not settled yet.

## Open-Meteo (planned source, ADR-0005)

- **Radiation values** are means over the preceding hour (Open-Meteo docs,
  read 2026-12).
