<p align="center">
  <img src="https://raw.githubusercontent.com/chriguschneider/hass-bright-side/master/docs/images/icon.svg" alt="Bright Side icon: a house whistling in the sun, one side of its roof lit, the other in the shade" width="120" />
</p>

<h1 align="center">Bright Side</h1>

<p align="center"><strong>Knows which side of your house the sun is on. Turns every solar panel into a light sensor for Home Assistant: direct and diffuse sunlight, sun per facade, shading demand and a PV forecast.</strong></p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <a href="https://hacs.xyz/"><img alt="HACS Custom" src="https://img.shields.io/badge/HACS-Custom-orange.svg" /></a>
  <a href="https://github.com/chriguschneider/hass-bright-side/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/chriguschneider/hass-bright-side/total" /></a>
  <a href="https://github.com/chriguschneider/hass-bright-side/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/chriguschneider/hass-bright-side/ci.yml?branch=master&label=CI" /></a>
  <a href="https://github.com/chriguschneider/hass-bright-side/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/chriguschneider/hass-bright-side" /></a>
  <a href="https://github.com/chriguschneider/hass-bright-side/commits/master"><img alt="Last commit" src="https://img.shields.io/github/last-commit/chriguschneider/hass-bright-side" /></a>
  <a href="https://buymeacoffee.com/chriguschneider"><img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00.svg" /></a>
  <a href="#ai-assisted-development"><img alt="AI Assisted" src="https://img.shields.io/badge/AI-assisted-2196F3.svg" /></a>
</p>

<p align="center">
  <a href="https://my.home-assistant.io/redirect/hacs_repository/?owner=chriguschneider&repository=hass-bright-side&category=integration"><img src="https://my.home-assistant.io/badges/hacs_repository.svg" alt="Open in HACS" /></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/chriguschneider/hass-bright-side/issues">Issues</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

## What it does

Your solar panels already know how strong the sun is. Bright Side reads that
out of them.

- **Sun and sky, separated.** Panels that face different ways reveal how much
  light comes straight from the sun and how much from the sky. A bright grey
  day no longer looks like sunshine.
- **Every facade.** How much sun is on the south windows, the east wall or a
  roof window right now, and whether that calls for shading. No light sensor
  needed there.
- **Every panel.** With optimizers or microinverters, Bright Side learns which
  panel is in the shade of the chimney at what time of day, and shows how each
  one performs against what it should deliver.
- **What comes next, if you want it.** Choose a weather source and Bright Side
  forecasts the yield of today and tomorrow and the sun on every facade,
  corrects the next hours by its own measurement, and shows how often it was
  right.
- **It says when it does not know.** Missing data, a throttled plant or an
  unsuitable sun position are reported, with the reason.

It only provides values. Moving the blinds stays with your automations.

> **Early version.** It works, but it has run on very few plants so far.

### What you need

- At least **two surfaces that face clearly different ways**, each with its own
  power reading (string, microinverter or optimizer). One orientation alone
  cannot separate sun and sky.
- A plant that is not throttled all the time. With a full battery and no
  feed-in, panels stop measuring light; Bright Side detects that.
- Snow on the panels makes the light unusable until it is gone.

## Installation

### HACS (recommended)

1. Click **Open in HACS** above, or in HACS → ⋮ → *Custom repositories* add
   `https://github.com/chriguschneider/hass-bright-side` as type *Integration*.
2. Download **Bright Side** and restart Home Assistant.
3. Settings → Devices & services → **Add integration** → *Bright Side*.

### Manual

Copy `custom_components/bright_side/` into your Home Assistant
`config/custom_components/` folder and restart.

## Configuration

1. **Add the integration.** All fields are optional: an outdoor temperature, the
   three sensors that reveal a throttled plant, and an entity that knows summer
   from winter.
2. **Add panel surface**, once per orientation: direction, tilt and rated power,
   plus the power sensors of all its panels. Every panel is then calculated on
   its own. Without a reading per panel, choose one sensor for the surface: it
   is then calculated as one large panel and learns its shading as a whole.
3. **Add facade**, once per wall or roof window that interests you.

The **horizon** of a surface describes what stands in front of it: one line per
point, direction and height in degrees.

```
0    3     # hills in the north
90   12    # the neighbour's house
150  3
```

### Weather forecast

Optional, and off by default. In the options (*Configure*) choose
**Open-Meteo** or **MeteoSwiss** as the weather forecast. Bright Side then reads
a forecast of global and diffuse radiation once an hour, at a minute of its
own. Everything that measures keeps working without it.

- **What leaves Home Assistant:** with Open-Meteo, the location, rounded to
  about one kilometre, goes to `api.open-meteo.com`. The exact location stays
  local. With MeteoSwiss, nothing: Bright Side reads the hourly forecast of a
  weather entity of the
  [MeteoSwiss integration](https://github.com/chriguschneider/hass-meteoswiss-weather),
  which you choose in a second step.
- **MeteoSwiss** needs a version of that integration that delivers diffuse
  radiation, with its hourly forecast turned on. The forecast is for the place
  chosen there. Its hours are split into quarters along the course of a clear
  sky. Source: MeteoSwiss.
- **When it fails,** the last forecast stays until it has run out, and Bright
  Side tries again after 5, 10, 20 and 40 minutes, then hourly. The attribute
  `forecast_age` of *Global horizontal irradiance* says how many minutes old
  the forecast is.
- **What you get:** the expected energy of today, of the rest of today and of
  tomorrow, for the plant and for every surface, in kWh. The surface sensors
  break it down per panel in the attribute `panels`. A day the forecast does
  not fully cover in daylight is *unknown*, not 0.
- **Power curve:** *Forecast energy today* and *tomorrow* carry the attribute
  `watts`: the expected power in W per quarter hour, keyed by local time with
  offset (`2026-06-21T13:15:00+02:00`), as other solar forecast integrations
  offer it. A quarter the forecast does not cover in daylight is left out. The
  attribute is not written to the recorder.
- **Cautious value:** the attribute `cautious` is a yield to count on when too
  much hope is expensive. Bright Side looks at the 15 past days with the most
  similar forecast and takes the worst of them, so it holds back more in
  unsettled weather than under a clear sky. `cautious_reached` says how often
  that held on your plant, in %, and `cautious_days` over how many days. The
  value is unknown until 20 days are scored. It is no guarantee, and Bright Side
  only offers it; it controls nothing.
- **Energy dashboard:** under Settings → Dashboards → Energy → Solar panels,
  choose *Bright Side* as the forecast of production.
- Weather data by [Open-Meteo.com](https://open-meteo.com/), licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The free service is
  for **non-commercial use only** ([terms](https://open-meteo.com/en/terms)).

### Weather station

Optional. The comparison is a check of your setup: a station that measures the
sunlight on its own shows whether the efficiency and horizon of your surfaces
are right. Choose a sensor with the global radiation of a station nearby as
*Weather station*, in W/m², from any integration. Bright Side compares its own
light with it and shows the difference of today so far and of yesterday in
percent; positive means the panels saw more light.

*How often the station reports*: keep **several times an hour** for almost every
station, a personal weather station that reports every minute as well as the
ten-minute means of the MeteoSwiss integration. Choose **once an hour, mean of
the past hour** only for a sensor that delivers exactly that.

Only ten minutes that both describe in full count, and an hourly value needs the
light of its whole hour. Ten minutes in which the light was missing or could not
be trusted, or the station said nothing, are left out on both sides. With the
MeteoSwiss integration, every value is filed under its measurement time, read
from the enabled *Measurement time* sensor of the same station; any other value
covers the time since the one before. The attribute `hours` says how long was
compared. The station has its own clouds, so a few percent are normal; a
difference that stays large day after day points at a wrong efficiency or
horizon. Nothing is downloaded, and the station never changes the light.
Illuminance in lux cannot be converted to W/m² well enough for this check.

### Entities

| Where | Entity | Meaning |
|---|---|---|
| Plant | Direct normal, diffuse, global and direct horizontal irradiance | The light, in W/m² |
| | Clear sky index | 100 % is a cloudless sky |
| | Sunshine, Sunshine today | Direct sun above 120 W/m² (WMO), and its hours |
| | Irradiance valid | Off while the light cannot be trusted; `reason` says why |
| | Model error | How well the surfaces agree with each other |
| | Shading threshold summer / winter | From how much sun a facade should be shaded |
| | Forecast energy today, remaining today, tomorrow | Only with a weather forecast: expected yield in kWh |
| | Difference to the station today / yesterday | Only with a weather station: the light against the station, in % |
| Facade | Direct sun | Sunlight on it without the light of the sky, in W/m² |
| | Shade | On while the sun calls for shading |
| Surface | Irradiance, Expected power, Performance | Measured, calculated, and one against the other |
| | Shading | Only with one sensor for the surface: share of the sun blocked right now |
| | Forecast energy today, remaining today, tomorrow | As for the plant; `panels` holds the value of every panel |
| Panel | Shading, Performance | Share of the sun blocked right now, and measured against expected |

### Closing a blind

```yaml
triggers:
  - trigger: state
    entity_id: binary_sensor.south_windows_shade
    to: "on"
    for: "00:02:00"
conditions:
  - condition: state
    entity_id: binary_sensor.bright_side_irradiance_valid
    state: "on"
actions:
  - action: cover.close_cover
    target:
      entity_id: cover.living_room
```

## How good is it?

On one real plant the light of a day was on average 5 % off a public weather
station a few kilometres away, and 13 % off in November and December. Numbers, limits and method:
[`docs/validation.md`](docs/validation.md).

## AI-assisted development

Built by Chrigu Schneider & Claude, a human and an LLM working together. The
architecture calls and the trade-offs are human; a good share of the
typing, refactors and tests is [Claude Code](https://claude.com/claude-code),
locally and as unattended agents on GitHub (see
[`docs/agent-automation.md`](docs/agent-automation.md)).

AI-assisted commits carry a `Co-Authored-By:` trailer, so the history stays
honest. The badge is there because being upfront about how software gets
made beats pretending otherwise.

If this is useful to you, [a coffee](https://buymeacoffee.com/chriguschneider) is a nice way to say thanks. (Claude doesn't drink coffee. More for me.)

## Contributing

Issues and PRs are welcome. Conventions for humans and AI assistants are in
[`AGENTS.md`](AGENTS.md), decisions in [`docs/adr/`](docs/adr/). The repo
layout and automation come from [repo-standard](https://github.com/chriguschneider/repo-standard).

## Licence

[MIT](LICENSE)
