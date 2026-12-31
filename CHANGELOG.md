# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Release tags carry a `v` prefix (e.g. `v0.1.0`); the release workflow turns
an annotated tag into a GitHub release using the matching section below as
release notes.

## [Unreleased]

First beta. Values, entity names and options may still change; please report
what looks wrong. Needs Home Assistant 2026.2.0 or newer. Snow on the panels
is not detected yet, and of a throttled plant only a full battery is.

### Added

- Direct and diffuse sunlight, measured by the solar panels themselves, plus
  sunshine now and hours of sunshine today.
- Direct sun on any facade or roof window, and whether it calls for shading,
  with separate thresholds for summer and winter.
- Surfaces with one power sensor or one per panel. With single panels, Bright
  Side learns which panel is shaded at which position of the sun and shows how
  each one performs against what it should deliver. A surface with one sensor
  is calculated as one large panel and learns its shading too. What was
  learned survives a restart; a damaged part of the stored data starts empty
  with a warning instead of stopping the integration. A surface whose direction
  or tilt you change learns anew; a new rated power or efficiency restarts its
  shading, while an accepted efficiency suggestion stays where it was.
- Every panel keeps its name, its entities and what it has learned when its
  sensor is renamed, and, if you say so when changing the surface, when it is
  replaced by a new one. Adding a panel never renames the others, and a panel
  can only belong to one surface.
- A check that says when the light cannot be trusted, and why: missing data, a
  throttled plant, or a sun position that does not allow it.
- Optional weather forecast from Open-Meteo, off by default. It refreshes once
  an hour, keeps the last forecast while the service is down, also across a
  restart without internet, and never holds
  up the measurement. Its age is shown as the attribute `forecast_age` of the
  global horizontal irradiance.
- MeteoSwiss as a weather source, read from the hourly forecast of a weather
  entity of the MeteoSwiss integration, without a request of its own. Its
  hours are split into quarters along the course of a clear sky. The hours of
  today that have passed are kept across a restart, so the forecast of today
  stays known although MeteoSwiss starts at the running hour.
- With a weather source, every facade shows the direct sun expected in the next
  three hours, when it first reaches the shading threshold, and the peak of
  today and tomorrow, so a morning decision does not have to wait for the sun.
  The time is unknown when no sun is expected within 24 hours, and it does not
  jump while a cloud passes.
- A problem sensor per surface with several panels: it turns on when a panel
  delivers less than half of what its neighbours deliver on three sunny days in
  a row, and names the panel and the size of the loss. Shade that is learned,
  or a surface that is weaker as a whole, is not reported.
- With a weather forecast chosen: expected energy today, remaining today and
  tomorrow, for the plant and every surface, with the value of every panel as
  an attribute of its surface. Bright Side can be chosen as the production
  forecast in the Energy dashboard.
- With a weather forecast chosen: how well it hits. Every day is compared with
  what the forecast said the evening before, as the error of yesterday's yield
  and of the last 30 days for the plant and every surface, and per facade how
  often sun was announced correctly, missed, or announced in vain. Days on
  which the plant was throttled or data is missing are left out and counted.
- With a weather forecast chosen: the next hours of the forecast move towards
  the light the panels measure now, fading back to the weather model within six
  hours. On a recorded winter, the error of the next hour fell from 38 to 28 %.
  A throttled plant or missing data corrects nothing.
- With a weather forecast chosen: the energy of today and tomorrow carries the
  power curve as the attribute `watts`, in 15-minute steps keyed by local time
  with offset, the way other solar forecasts offer it, so a battery automation
  only needs a new entity. The curve stays out of the recorder. Next to it, a
  cautious value (`cautious`, kWh): the forecast cut down to what the worst of
  the 15 past days with a similar forecast brought. `cautious_reached` says how
  often that held on your plant. Unknown until 20 days are scored.
- A suggested efficiency per surface, so it no longer has to be guessed: from
  hours that are clear and free of shade, Bright Side works out what the surface
  really delivers against a cloudless sky. It is unknown until 20 such hours
  are collected, and it is only a suggestion: copy it into the surface's
  settings if it convinces you.
- Optionally compare the light with a weather station: choose a sensor with the
  global radiation of a station nearby, and Bright Side shows how far its own
  light was off today so far and yesterday, in percent, with the number of
  hours compared. Stations that report every minute or every ten minutes work
  as well as hourly ones; values of the MeteoSwiss integration are filed under
  the time they were measured. Only ten minutes that both describe in full are
  compared; ten minutes with missing or untrusted light are left out. A day
  clearly off points at a wrong efficiency or horizon.
- A rated power that is far too small for a surface (5 for 5 kWp) is refused
  with the hint that it is asked in watts. German texts say *gedrosselt* and
  *Panel* throughout.

## [v0.0.1] — 2026-12-30

### Added

- Repository scaffold from `repo-standard`: conventions (`AGENTS.md`), ADR
  process, CI, release workflow and opt-in agent automation.

[Unreleased]: https://github.com/chriguschneider/hass-bright-side/compare/v0.0.1...HEAD
[v0.0.1]: https://github.com/chriguschneider/hass-bright-side/releases/tag/v0.0.1
