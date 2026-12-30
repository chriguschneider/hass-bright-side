# ADR-0005: Weather sources are pluggable and optional

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

The measurement knows the light now. A forecast (yield, sun on a facade in 20
minutes) needs a weather service. None is best everywhere: in Switzerland
MeteoSwiss is local, elsewhere Open-Meteo offers global and regional models.

## Decision

- Everything that measures works without any weather source and without
  network access.
- A forecast source is one module that returns global and diffuse radiation
  with a timestamp convention stated in `docs/upstream.md`. Everything after
  that (planes, shading, correction by the measurement) is shared.
- Planned sources: the entities or service of the
  [MeteoSwiss integration](https://github.com/chriguschneider/hass-meteoswiss-weather),
  read inside Home Assistant, and Open-Meteo. Each gets its own ADR with host,
  cadence and attribution before it is implemented.

## Consequences

Bright Side does not download MeteoSwiss data itself; what is missing there
(diffuse radiation) is added there. Users choose one source, or none.
