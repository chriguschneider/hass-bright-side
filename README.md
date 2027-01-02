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
  <a href="https://github.com/chriguschneider/hass-bright-side/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/chriguschneider/hass-bright-side?include_prereleases" /></a>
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

> **Beta.** Bright Side has run on very few plants so far. Values, entity names
> and options may still change between beta versions. Please
> [report](https://github.com/chriguschneider/hass-bright-side/issues) what looks
> wrong. It needs **Home Assistant 2026.2.0** or newer.

## What it does

Your solar panels already know how strong the sun is. Bright Side reads that
out of them.

![Two houses under equally bright skies. In the sun, one side of the roof delivers 1969 W and the other 254 W: there is direct sun on the south windows and Shade is on. Under clouds both sides deliver 1094 W: no direct sun, and Shade is off.](https://raw.githubusercontent.com/chriguschneider/hass-bright-side/master/docs/images/sun-or-sky.png)

- **Sun and sky, separated.** Panels that face different ways reveal how much
  light comes straight from the sun and how much from the sky. A bright grey
  day no longer looks like sunshine.
- **Every facade.** How much sun is on the south windows, the east wall or a
  roof window right now, and whether that calls for shading. No light sensor
  needed there.
- **Every panel.** With optimizers or microinverters, Bright Side learns which
  panel is in the shade of the chimney at what time of day, and shows how each
  one performs against what it should deliver.
- **Your house from above.** The bundled [card](#card) puts every panel in its
  place without you drawing anything. An optional [page](#page-in-the-sidebar)
  in the sidebar shows which panel needs a look.
- **What comes next, if you want it.** Choose a weather source and Bright Side
  forecasts the yield of today and tomorrow and the sun on every facade,
  corrects the next hours by its own measurement, and shows how often it was
  right.
- **It says when it does not know.** Missing data, a throttled plant or an
  unsuitable sun position are reported, with the reason.

It only provides values. Moving the blinds stays with your automations.

### What you need

- At least **two surfaces that face clearly different ways**, each with its own
  power reading (string, microinverter or optimizer). One orientation alone
  cannot separate sun and sky.
- A plant that is not throttled all the time. With a full battery and no
  feed-in, panels stop measuring light. **Only that case is detected**, and only
  if battery charge, PV input and inverter output are all configured. A limit on
  the export is not detected.
- **Snow on the panels is not detected yet** ([#17](https://github.com/chriguschneider/hass-bright-side/issues/17)).
  Until it is gone, the light is wrong.

## Installation

### Marketplace (HACS before Home Assistant 2026.11)

1. In Settings → Marketplace → ⋮ → *Custom repositories* add
   `https://github.com/chriguschneider/hass-bright-side`, or use the button
   above.
2. For a beta choose *Include pre-releases* in the ⋮ menu of Bright Side. In
   HACS pick the version when you download.
3. Install **Bright Side** and restart Home Assistant.
4. Settings → Devices & services → **Add integration** → *Bright Side*.

### Manual

Copy `custom_components/bright_side/` into your Home Assistant
`config/custom_components/` folder and restart.

## Configuration

1. **Add the integration.** All fields are optional: an outdoor temperature, the
   three sensors that reveal a throttled plant, and an entity that knows summer
   from winter. *Show in the sidebar* is on: open
   [Bright Side in the sidebar](#page-in-the-sidebar) and it takes you through
   the rest [step by step](#setting-up-step-by-step).
2. **Add panel surface**, once per orientation: direction, tilt and rated power
   **in watts** (5000 for 5 kWp), plus the power sensors of all its panels. Every
   panel is then calculated on its own. Without a reading per panel, choose one
   sensor for the surface: it is then calculated as one large panel and learns
   its shading as a whole.
3. **Add facade**, once per wall or roof window that interests you.

### Setting up step by step

*Setup* on the page has two views of the same settings, *Overview* and *Step by
step*. A new plant without a roof opens step by step: roofs, the sensors of the
panels, the house, facades, weather and station, older days, and the energy of
the house. Every step is
saved at once and can be left out and caught up with later; the bar says which
are done, left out or open, and coming back opens the first open one. Done is
read from the plant, also when it was set somewhere else; only what you left out
is remembered, in that browser. The last step says what works now and what takes
a few days, and leads to *Today*.

Without the page, the same is done on the integration page: *Add panel surface*
and *Add facade* are buttons on the integration page
(Settings → Devices & services → Bright Side), not steps of the first form. With
the [page in the sidebar](#page-in-the-sidebar) both are also under *Setup →
Surfaces and sensors*.

**Shading.** A facade is shaded when its direct sun passes a threshold: 200 W/m²
in summer, 350 W/m² in winter, adjustable between 50 and 800 W/m² with the two
*Shading threshold* numbers. Summer is April to September (October to March in
the southern hemisphere) unless you choose a season entity and say which of its
states mean summer. **Learning** the shading of a panel needs a few sunny days
(two at the least); the attribute `learned` of its shading tells.

The **horizon** of a surface describes what stands in front of it: one line per
point, direction and height in degrees.

```
0    3     # hills in the north
90   12    # the neighbour's house
150  3
```

### Weather forecast

Optional, and off by default. Choose **Open-Meteo** or **MeteoSwiss** on the page
under *Setup → Weather forecast*, or in the options (*Configure*). Bright Side then reads
a forecast of global and diffuse radiation once an hour, at a minute of its
own. Everything that measures keeps working without it.

- **What leaves Home Assistant:** with Open-Meteo, the location, rounded to
  about one kilometre, goes to `api.open-meteo.com`. The exact location stays
  local. With MeteoSwiss, nothing: Bright Side reads the hourly forecast of a
  weather entity of the
  [MeteoSwiss integration](https://github.com/chriguschneider/hass-meteoswiss-weather),
  which you choose in a second step.
- **Old forecasts** are a separate matter, whichever source you chose. Only when
  an administrator presses *Fetch with old forecasts* under *Setup → History*
  and answers the question with yes, the location, rounded to about one
  kilometre, goes to `previous-runs-api.open-meteo.com`: one request per month
  of days, up to 36 in a run, with the dates and the weather model, and nothing
  else about your plant. The answer is not remembered, every run asks again.
  Days calculated from these forecasts never count for the hit rate.
- **MeteoSwiss** needs version 1.2.0 or newer of that integration, the first
  that delivers diffuse radiation, with its hourly forecast turned on. The forecast is for the place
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
  value is unknown until 20 days are scored. It is no guarantee.
- **Winter:** the forecast is worse in winter. Measured with Open-Meteo, the
  daily error was 10 % over August to December, but 24 % in November and
  December, and too high by 8 % ([`docs/validation.md`](docs/validation.md)).
- **Energy dashboard:** under Settings → Dashboards → Energy → Solar panels,
  choose *Bright Side* as the forecast of production.
- Weather data by [Open-Meteo.com](https://open-meteo.com/), licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The free service is
  for **non-commercial use only** ([terms](https://open-meteo.com/en/terms)).

### Weather station

Optional. The comparison is a check of your setup: a station that measures the
sunlight on its own shows whether the efficiency and horizon of your surfaces
are right. Choose a sensor with the global radiation of a station nearby, in
W/m², from any integration: on the page under *Setup → Check against a station*,
or as *Weather station* in the options. A light sensor in lux is refused. Bright Side compares its own
light with it and shows the difference of today so far and of yesterday in
percent; positive means the panels saw more light.

*How often the station reports*: keep **several times an hour** for almost every
station, a personal weather station that reports every minute as well as the
ten-minute means of the MeteoSwiss integration. Choose **once an hour, mean of
the past hour** only for a sensor that delivers exactly that.

Only ten minutes that both describe in full count, and an hourly value needs the
light of its whole hour. Ten minutes in which the light was missing or could not
be trusted, or the station said nothing, are left out on both sides. Values
of the MeteoSwiss integration are filed under their measurement time, read from
the enabled *Measurement time* sensor of the same station. The attribute `hours` says how long was
compared. The station has its own clouds, so a few percent are normal; a
difference that stays large day after day points at a wrong efficiency or
horizon. Nothing is downloaded, and the station never changes the light.
Illuminance in lux cannot be converted to W/m² well enough for this check.

### House, grid, battery and prices

Optional. The tab *Energy* of the [page in the sidebar](#page-in-the-sidebar)
shows it, and from the day you set it up Bright Side keeps what your house used,
where that came from and what it cost.

Open *Configure* on the integration page and switch on *Go on to house, grid,
battery and prices*. Four short steps follow, and every field may stay empty:

- **House:** its power. Without such a sensor it is calculated from sun, grid and
  battery.
- **Grid** and **battery:** one sensor that is positive one way and negative the
  other, or one sensor for each way. Bright Side shows what your sensors say right
  now and asks what a positive value means.
- **Battery:** also its charge in percent, what can be used of it, and the reserve
  it does not go below.
- **Prices:** what a kWh costs and brings, each as a number or a sensor; also what
  the plant cost and since when it runs.

Where your Energy dashboard already names suitable sensors, they are filled in
the first time; check them. To take everything out again, empty the fields.
Power sensors need statistics (`state_class: measurement`) for everything but the
present moment.

Bright Side only reads. Consumption, charge, prices and money stay in Home
Assistant, and are neither in the logs nor in the diagnostics file you attach to
an issue.

### Entities

| Where | Entity | Meaning |
|---|---|---|
| Plant | Direct normal, diffuse, global and direct horizontal irradiance, Clear sky DNI | The light, in W/m² |
| | Clear sky index | 100 % is a cloudless sky |
| | Sunshine, Sunshine today | Direct sun above 120 W/m² (WMO), and its hours |
| | Irradiance valid | Off while the light cannot be trusted; `reason` says why |
| | Curtailment | On while a full battery throttles the plant; needs the three sensors |
| | Model error | How well the surfaces agree with each other |
| | Shading threshold | The threshold of the season in force, in W/m² |
| | Shading threshold summer / winter | Numbers: from how much sun a facade should be shaded (default 200 / 350, range 50 to 800) |
| | Forecast energy today, remaining today, tomorrow | Only with a weather forecast: expected yield in kWh |
| | Forecast error yesterday / 30 days, Sun forecast hit rate | Only with a weather forecast: how well it hit |
| | Difference to the station today / yesterday | Only with a weather station: the light against the station, in % |
| Facade | Direct sun | Sunlight on it without the light of the sky, in W/m² |
| | Shade | On while the sun calls for shading |
| | Direct sun next hours, Sun expected at, Direct sun peak today / tomorrow | Only with a weather forecast |
| Surface | Irradiance, Expected power, Performance | Measured, calculated, and one against the other |
| | Suggested efficiency | Unknown until 20 clear, unshaded hours are collected |
| | Shading | Only with one sensor for the surface: share of the sun blocked right now |
| | Weak panel | Only with several panels: on when one delivers clearly less than its neighbours |
| | Forecast energy today, remaining today, tomorrow | As for the plant; `panels` holds the value of every panel |
| | Forecast error yesterday / 30 days | As for the plant |
| Panel | Shading, Performance | Share of the sun blocked right now, and measured against expected |

<a id="the-card"></a>

### Card

![The card in its two looks, dark and light: the house from above with two roofs, a garage and a balcony, the power of every panel, a bar with the energy delivered today and still to come, and the sun with the time on the edge of the tile between sunrise and sunset. Beside it the pop-up of a panel: its course of the day, measured in full colour, expected pale, a gap hatched and now as a red line, and its known shade.](https://raw.githubusercontent.com/chriguschneider/hass-bright-side/master/docs/images/card.png)

Edit a dashboard, add a card and choose *Bright Side*. (Not in the list right
after the installation? Reload the browser.) There is nothing to set: the
panels are arranged from the azimuth and tilt of your surfaces and the numbers
of your panels, with the sunny side of the house at the bottom.

- **The energy of today** is the big number, the power now is beside it. The bar
  shows how much of the day is delivered; what is still to come needs the
  [forecast](#weather-forecast).
- **The sun** runs along the edge of the tile, in its true direction from the
  house. Drag it back and the whole card shows that time of today. Drag it ahead,
  up to sunset, and it shows what the [forecast](#weather-forecast) expects. Let
  go and it returns to the present. The arrow keys work too. If the forecast
  ends before the evening, nothing is said about what is still to come.
- **Every panel** shows its power, after sunset its energy of the day.
- **The bars around the house** are your facades: the stronger the orange, the
  more directly the sun shines on them. Under clouds they stay pale.
- **Darker, with a small shade symbol** is a panel in a shade that Bright Side
  has learned. A **small orange triangle** in its top corner marks a panel that
  has been weak for days, as the *Weak panel* sensor of its surface says; on the
  page also one listed under *Needs you*. A difference of the moment, like the
  morning shadow of a chimney, is not marked: the pop-up only says that the
  panel delivers less than its neighbours right now. **Hatched** always means
  that nobody knows: a sensor that reports nothing, a gap in a chart.
- **Tap** the numbers at the top, a panel or a facade for its course of the day
  and the details. What was measured is in full colour, what is expected is pale.

Learning a shade takes a few sunny days. If you know the reason already, an
administrator can tap the panel and choose *This is normal shade* while the sun
is on it. After a tree was cut or a panel replaced, *Learn again* forgets what
was learned about that panel.

**Facades** are added in the visual editor too: a side of the house without one
shows a plus, with the name and the direction filled in. Tap a facade to change
it, to remove it, or to hide it in this picture. Where it stands follows from its
direction, so it cannot be dragged. Adding, changing and removing holds for all of
Home Assistant at once and is for administrators. A second facade on the same side
is added on the integration page.

**After an update** and the restart of Home Assistant, a window that stayed open
loads the new version by itself, also on a tablet on the wall. While somebody
uses it or has unsaved changes, a line with a button says so instead.

**If a panel is not where it belongs**, open the visual editor, where *What it
shows* is open already. Drag it to its
place, or tap it and then the place. Drag the name of a surface to move the
whole surface, or tap it for its settings. Dormers, chimneys and roof windows
can be added too. The [page in the sidebar](#page-in-the-sidebar) does the same
once for all cards; a card you arrange itself keeps its own arrangement.

Panels numbered by row and column, such as *Roof 2.4*, are placed at once: row 1
is at the eaves, and a missing number stays an empty place. Panels numbered 1,
2, 3 … are broken into even rows; set *Panels per row* if yours are different.

<details>
<summary>The same in YAML</summary>

Only what differs from the automatic layout is written down, all of it optional.
Without `rotate`, `surfaces`, `obstacles` and `hidden_facades` the card follows the arrangement
stored on the [page](#page-in-the-sidebar); `surfaces: {}` alone asks for the
automatic layout instead.

```yaml
type: custom:bright-side-card
title: Solar roof
look: home-assistant   # or bubble: round and filled, pop-ups from the bottom
facades: true          # false hides all facades
numbers: true          # false hides the numbers on the panels
rotate: 0              # turn the house clockwise: 90, 180 or 270
surfaces:
  South roof:          # name or ID of the surface; the visual editor writes the
                       # ID, which stays when you rename the surface
    columns: 5         # panels per row
    mirror: true       # column 1 is on the right
    from_ridge: true   # row 1 is at the ridge
    column_first: true # the first number is the column
    upright: true      # draw the panels upright
    move: [1, 0.5]     # move the surface right and down, in panels
    panels:
      "2.3": [2, 4]    # panel: [row, column]; keep the quotes
obstacles:
  - type: dormer       # or chimney, window
    surface: South roof
    row: 1             # its lowest row and first column
    column: 2
    width: 2           # in panels, halves are possible
    height: 1
hidden_facades:        # single facades to leave out, by name or ID
  - North windows
```

</details>

<details>
<summary>Other colours</summary>

Card and page follow the light or dark theme by themselves. A theme can set its colours:

| Property | Colours | Default |
|---|---|---|
| `bright-side-panel-color` | Panels, and in lighter tones all that rests | `#44739E` |
| `bright-side-panel-text-color` | Numbers on the panels | `#FFFFFF` |
| `bright-side-yield-color` | Bar in a panel | `#FF9800` |
| `bright-side-battery-color` | On the page the power of the battery | `#44739E` |
| `bright-side-grid-color` | On the page the power of the grid, and the buying price | `#90A0AB` |
| `bright-side-light-color` | Day so far, energy, facades in the sun | `#FF9800` |
| `bright-side-sun-color` | The sun | `#FFD700` |
| `bright-side-sun-ring-color` | The ring around it | `#FF9800` |
| `bright-side-moon-color` | The moon; on the page the latest forecast, and shade | as the panels, dark `#84D1FD` |
| `ha-family-accent` | What can be pressed on the page, also in other extensions of this family. On a dashboard the card uses the primary colour of your theme. | `#44739E` |
| `ha-family-accent-text` | Blue text on the page | `#44739E`, dark `#84D1FD` |

</details>

### Page in the sidebar

![The page on a wide screen: "18 of 19 compared panels run well", below it one panel that needs a look, the course of the day with what was measured and what is expected, and the card with the house. Below it on a phone, light and dark: the energy of every panel, today and tomorrow with what was measured and what is expected, and the learned shade of two panels as maps of the sky.](https://raw.githubusercontent.com/chriguschneider/hass-bright-side/master/docs/images/page.png)

Setting up a new plant asks *Show in the sidebar*, and it is on unless you turn
it off. A plant that was set up before the question existed stays as it is: go to
*Settings → Devices & services → Bright Side → Configure* and turn it on there.
Everybody who is signed in can open the page, only administrators can change
something.

- **Today** begins with how things are: how many panels run well, that the sun
  has set, or that no shade is learned yet. *Needs you* lists only what somebody
  can act on, judged over several days: a panel that has delivered nothing for
  three days while its neighbours did, and one that has been weak for days
  without a known shade. A weak hour or a shadow of the morning is not listed.
  Each row says what to check. *Show panel* opens it under *Solar*;
  administrators can choose *Ask again in a week*, and *Normal shade* while the
  sun is on the panel. It takes three days with values before there is a
  verdict, and a single panel has none. Beside it are the card
  with your house and the course of the day. The number on
  the tab is that of the entries under *Needs you*. The house there has one field
  per surface with its name and its energy of today. The bar in it says how much
  of what the whole day should bring is there already; without a weather forecast
  there is none. The number in an orange corner counts the panels of that surface
  under *Needs you*. Point at an entry, or tap it on a phone, and its surface
  lights up. Tap a surface to see its panels under *Solar*.
- **Solar** has three views. *Yield* shows what the plant delivered in a *Day*,
  *Week*, *Month* or *Year*, with arrows to page back: a day by the hour, a week
  and a month by the day, a year by the month. A month in a year is the average
  per full day, so the running one can be compared; pick a bar to read its sum.
  *Month* opens with the last 30 days and names the sum of the 30 before, *Year*
  opens with the last 12 months and has the 12 before beside them in grey; a
  step back shows whole months and years. Days without a value are hatched and
  not counted. The house from above has the energy of every panel in the chosen
  period, and the list below it compares each with the best one of its surface;
  a panel with fewer days than others says so. All panels are written in one
  unit, Wh while the best one is below 1 kWh, then kWh, so that small differences
  show. Tap a panel for its course of the day. On a phone a house with many
  panels can be moved sideways. The last 35 days are stored from the start; the
  arrow back ends where nothing is stored, and a panel whose sensor has no
  statistics is named. *Shade* shows your
  house with one number per panel: the share of the direct sun it misses over a
  cloudless year. A pale number is not fully known yet, as less than half of that
  sun has been learned. Tap a panel for the box below or beside the house: how it
  is, from when to when it is in the shade today, its energy of today, the best
  panel of the surface and a map of the sky, with the direction of the sun from
  left to right and its height upwards. The larger the square, the more sun is
  blocked; hatched is not learned yet. Administrators can there say *This is
  normal shade* or *Learn again*. The same box opens under *Yield* for a panel
  that *Show panel* under *Needs you* leads to. *Forecast* pages like *Yield* through days, weeks, months and
  years, one day ahead at most: the pale bar is the forecast of the evening
  before, the full one what was measured. Days recalculated later from old
  weather forecasts are marked. Beside it, *How good was the forecast?* always
  covers the last 30 days: how far off on average, how many days were within
  25 %, how many more than 25 % off, which do not count and why, and the
  tendency. Recalculated days never count there.
- **Energy** is there with the first sensor for house, grid or battery (see
  [House, grid, battery and prices](#house-grid-battery-and-prices)). It pages
  through days, weeks, months and years like *Yield*. It says which share of the
  power was home-made, from sun and battery, and how much came from the grid;
  what the house used, beside what is usual on that weekday; how full the battery
  is, when it is full and how long it lasts; the prices by the hour when one of
  them is a sensor; and what the plant earned and saved, what it still owes and
  about when it is paid off. Today is shown by the hour, with what is expected
  until midnight in pale. Of past days only the sums are kept. A box without its
  sensors is not there, and one line tells an administrator what would add one.
  The page only reads.
- **Weather** is there when the plant has a facade. One box per facade shows the
  direct sun on it now, its hours of today and one sentence: shade now, shade
  later today from about when to when, or leave it open. *Shade now* is what the
  shading sensor of the facade says; only the times come from the forecast. Below
  are the thresholds for summer and winter, which an administrator changes with a
  slider, and the hours of sun of today and the last 30 days. The page moves no
  blind: your automations do, with the shading sensors.
- **The chart of the day** is the same on *Today* and under *Forecast*, with a bar
  per hour. The full bar is what was measured, the pale one beside it the
  forecast of the evening before, the dashed line the latest forecast. Tomorrow
  has the dashed line only, as its evening before is not over yet. Both days
  share height and scale. Pick an hour, by touch, mouse or the arrow keys, to
  read its values. The pale bars are missing while there is no forecast of the
  evening before, as on the first day.
- **Setup** is there for administrators only, as an *Overview* or
  [step by step](#setting-up-step-by-step). The overview says at the top whether the
  panels, the weather forecast and the station deliver. Below it lists what can be
  set and says how it is. *Arrange the house* puts panels, dormers and chimneys in their place
  and adds facades, for the page and for every card that has no arrangement of its
  own. *Weather forecast* and *Check against a station* are chosen there and saved
  at once; before Open-Meteo is chosen, a question says what is sent. *Surfaces and
  sensors* adds, changes and takes out roofs, their panels and facades. When a new
  sensor takes the place of an old one, say so: the panel then keeps its learned
  shade and its past days. Before anything learned is lost, a question says what.
  *House, grid, battery and prices* says what is set and what has no value, and
  leads to the settings of the integration.
  Beside it you can take the page out of the sidebar again.
- **Setup → History** fetches older days, back to 1 January of the year before
  last, as far as the statistics of Home Assistant go. *Only from Home
  Assistant* starts at once and nothing leaves the house. *Fetch with old
  forecasts* also asks Open-Meteo what it had forecast, after a question that
  says what is sent (see [Weather forecast](#weather-forecast)); it needs a
  chosen weather source. Either way the shade of the panels is learned from
  these days as well; what *Learn again* threw away does not come back. The run
  goes on when you close the page and can be stopped. It needs the recorder.

### Closing a blind

The entity IDs below are those of an English system with a facade named *South
windows*; yours follow your language and your names.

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

On one real plant the light of a day was on average 6 % off a public weather
station a few kilometres away, and 12 % off in November and December. Numbers,
limits and method: [`docs/validation.md`](docs/validation.md).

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
