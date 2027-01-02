# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Release tags carry a `v` prefix (e.g. `v0.1.0`); the release workflow turns
an annotated tag into a GitHub release using the matching section below as
release notes.

## [Unreleased]

### Added

- **Set up Bright Side step by step, on the page.** *Setup* now has two views of the same settings, *Overview* and *Step by step*: roofs, panel sensors, the house, facades, weather, older days and the energy of the house, one after the other. Every step is saved at once, can be left out and caught up with, and the last one says what works now and what takes a few days. A new plant without a roof starts there.
- **A new plant is asked whether the page should be in the sidebar,** and it is on unless you say no. Nothing changes for a plant you already have.
- **A new tab *Energy* shows where the power of your house comes from.** For a day, a week, a month or a year: the share that was home-made from sun and battery, what came from the grid, what the house used compared with a usual day, the battery, the prices and the money, with what the plant still owes. Today is by the hour, with the rest of the day expected in pale, when the battery is full and how long it lasts. It appears with the first sensor for house, grid or battery, each box only with its sensors, and it only reads. *Setup* says what is set.
- **A new tab *Weather* tells you which facade to shade.** For every facade it shows the direct sun now and one plain sentence: shade now, later today from about when to when, or leave it open. You can change the summer and winter thresholds right there, and see the hours of sun of the last 30 days. The tab appears when your plant has a facade, and it moves no blind.
- **Set up roofs, panels and facades on the page, under *Setup → Surfaces and sensors*.** Add, change and take out: name, direction, tilt, rated power, the sensors of the panels, and whether they are counted from right to left. If you swap a sensor, you are asked whether it is a new panel; if it is not, the panel keeps its learned shade and its past days. With one panel more or less the rated power follows, so the others keep theirs too. Before anything learned is lost, a question says what. Even the first roof can be added here.
- **Choose the weather source and the station on the page, under *Setup*.** *Weather forecast* suggests a source and says why; before Open-Meteo is chosen, a question says what is sent. *Check against a station* lists the sensors that measure sunlight. Both are saved at once, and a change somebody else made meanwhile is never overwritten without a word.
- ***Setup → History* fetches older days.** *Only from Home Assistant* reads the energy of every panel from the statistics and learns the shade from it; nothing leaves the house. *Fetch with old forecasts* also gets what had been forecast then: it asks first, and only after a yes the location, rounded to about one kilometre, goes to `previous-runs-api.open-meteo.com`, up to 36 times in a run. Every run asks again. You see how far it is, can stop it, and it goes on when the page is closed.
- ***Solar → Forecast* pages through days, weeks, months and years**, one day ahead at most: what was forecast the evening before beside what was measured. A new box says how good the forecast was over the last 30 days: how far off, how many days were within 25 % and how many more than 25 % off, which do not count, and the tendency. Days recalculated from old weather forecasts are marked and never count there. Tomorrow shows the latest forecast alone, as its evening before is not over. The box takes the place of the chart of the last 30 days; *Month* shows that now.
- ***Solar → Yield* shows your house from above with the energy of every panel** in the chosen period; tap a panel for its course of the day. The house and the list below it write all panels in the same unit, Wh while the best one is below 1 kWh and kWh with two decimals from then on (none from 100 kWh), so that the difference between two panels shows.
- ***Solar → Yield* pages through days, weeks, months and years.** A day is shown by the hour, a week and a month by the day, a year by the month, as the average per full day so that the running month compares. The last 30 days name the sum of the 30 before, and a year stands beside the one before, in grey. Days without a value are hatched and count for nothing. Month and year open with the last 30 days and the last 12 months; paging back shows whole months and years. The last 35 days are there from the start; the arrow back ends where nothing is stored.
- **The chart of the day shows what was forecast the evening before.** On *Today* and under *Solar → Forecast* there is now one bar per hour: the pale one is the forecast of the evening before, the full one beside it what was measured, and the dashed line the latest forecast. Pick an hour, with a finger or the arrow keys, to read its values. Today and tomorrow share their height and scale. The pale bars begin with the first evening on which Bright Side could keep the forecast. The line *Estimated this morning* left *Today*; the pop-up of the card keeps it.
- **You can tell Bright Side about your house, grid, battery and prices.** From the day you set it up, Bright Side keeps what your house used, where that came from and what it cost. Under *Settings → Devices & services → Bright Side → Configure*, switch on *Go on to house, grid, battery and prices*. Every sensor is optional, and what a positive value means is asked while you see what your sensors say. Bright Side only reads, and none of it gets into logs or diagnostics.

### Changed

- ***Solar → Shade* shows your house with the shade over the year on every panel** in place of one map per panel. Tap a panel for everything about it: how it is, from when to when it is in the shade today, its energy of today, the best panel of its surface and the map of the sky, with *This is normal shade* and *Learn again*. *Show panel* under *Needs you* now opens the same box under *Yield* instead of a pop-up.
- ***Needs you* lists only what you can do something about,** judged over several days instead of today alone: a panel that has delivered nothing for three days, or has been weak for days without a known shade. Each row says what to check, and administrators can have it ask again in a week. A weak hour no longer lists a panel, and a single silent sensor no longer does either. The status above it takes three days with values before it says how many panels run well.
- **On the page nothing about roofs and facades leads to the settings of Home Assistant any more.** Only efficiency, horizon and *Use for the light calculation* of a roof are still there, under *Setup → All other options*.
- **The box *Data* moved from *Today* to the top of *Setup*.** It says whether the panels, the weather forecast and the station deliver, and like all of *Setup* only administrators see it.
- **A station that does not measure in W/m² is refused,** with the reason, when it is chosen. A light sensor in lux could be stored before and was then never compared.
- **The card marks a panel in orange only when it has been weak for days,** as the *Weak panel* sensor says. A panel that delivers less than its neighbours for a while, for example in the morning shadow of a chimney, is no longer marked: its pop-up says so in neutral words. Without the *Weak panel* sensor the card on a dashboard shows no orange corner. The page also marks the panels listed under *Needs you*.
- **The page has the tabs *Today*, *Solar*, *Energy*, *Weather* and *Setup*.** The former tabs *Panels*, *Shade* and *Forecast* are now the views *Yield*, *Shade* and *Forecast* of *Solar*, and show the same as before. Bookmarks of the old addresses still work.
- **The house on *Today* shows your roofs instead of every single panel.** Each surface has one field with its name, its energy of today and a bar: how much of what the whole day should bring is there already. The bar needs a weather forecast. When panels of a surface are listed under *Needs you*, their number is in its corner, and pointing at one lights up the other. Tap a surface to see its panels under *Solar → Yield*. The card on a dashboard stays as it was, with every panel.

## [v0.1.0-beta.3] — 2027-01-02

![The page Today before and now, with the same invented house. Before, the panels on the house showed only their power. Now every panel has its number and every surface its name, the panel named under "Needs you" is lit, and a film quote stands beside the entry. Below it the same on a phone, dark.](https://raw.githubusercontent.com/chriguschneider/hass-bright-side/master/docs/images/beta-3.png)

**The page in the sidebar now shows you where the panel that needs a look is.** Every panel on the house has its number, every surface its name. Point at the entry, or tap it on a phone, and that panel lights up. A few film and TV references now wink at you too, until you switch them off.

**This is a beta** for people who have panels facing at least two directions and like to test: in *Settings → Marketplace* (HACS before Home Assistant 2026.11) add `https://github.com/chriguschneider/hass-bright-side` under *Custom repositories*, choose *Include pre-releases* in the ⋮ menu of Bright Side and install or update it.

**What you need to do:** restart Home Assistant after the update. Windows with the card or the page then load the new version by themselves as soon as nobody is using them; if one says it has to be reloaded, reload it.

### Details

#### Added

- **A wink beside a few states.** A short film or TV reference stands on the page and in its pop-ups, always next to the plain words, never instead of them. Not your thing? An administrator switches it off on the page under *Setup → I have no sense of humour*, or under *Settings → Devices & services → Bright Side → Configure*. The card on a dashboard stays plain.
- ***Today* says when the sun has set.** This one stays with the humour switched off.

#### Changed

- **Every panel on the house of *Today* shows its number, and every surface its name,** so the panels named under *Needs you* are easy to find.
- **Row and panel point at each other.** Pointing at a row under *Needs you*, focusing it or tapping it lights up its panel. Pointing at or focusing such a panel lights up its row. Tapping a panel opens its pop-up.
- **The house has more room on a wide screen.**
- **A panel that was weak keeps its orange corner after sunset,** on the page. The card on a dashboard stays as it was.

#### Fixed

- A panel whose first known sun positions are all shaded, as on winter mornings, is no longer expected to deliver too little for the rest of the day.
- The times of sunrise and sunset on the edge of the card no longer bend around a corner; they always stand on a straight side.
- A number and its unit (W, kWh, %, min) no longer break apart at the end of a line on the card, in its pop-ups and on the page.
- Shortly before sunset the card no longer says "about 0.0 kWh to come"; the statement is left out once less than 0.05 kWh is expected.

## [v0.1.0-beta.2] — 2027-01-01

![The page Today on a computer, light, and on a phone, dark: "18 of 19 compared panels run well", the one panel that needs a look, the course of the day, and the house from above with the power of every panel. Beside the phone the card in its two looks, light and dark.](https://raw.githubusercontent.com/chriguschneider/hass-bright-side/master/docs/images/beta-2.png)

**See your house from above, with every solar panel in its place.** The new card shows what each panel delivers and which side the sun is on. An optional page in the sidebar tells you which panel needs a look. Also fixed: a low winter sun was mistaken for bright sky, so *Shade* could come late or end early.

**This is a beta** for people who have panels facing at least two directions and like to test: in *Settings → Marketplace* (HACS before Home Assistant 2026.11) add `https://github.com/chriguschneider/hass-bright-side` under *Custom repositories*, choose *Include pre-releases* in the ⋮ menu of Bright Side and install or update it.

**What you need to do:** restart Home Assistant after the update, then reload the browser once in every window that stays open, such as a tablet on the wall. What Bright Side has learned starts over once, and templates that read panel names may need the new ones; both are explained under *Changed*.

### Details

#### Added

- **A card with your house from above.** It arranges the panels by itself, from the direction and tilt of your surfaces and the numbers of your panels. It shows the energy of today, what is still to come, the power of every panel and which facade the sun is on. Drag the sun along the edge to see any time of today, back as it was or ahead as the forecast expects it. A tap opens the details. Add it to a dashboard as *Bright Side*, in a Home Assistant or a round, filled look.
- **Known shade or a weak panel?** In a shade that Bright Side has learned, a panel is darker and has a small symbol. One that is weak without a known reason gets a small orange triangle. Administrators can call a shade normal at once, or let it be learned again.
- **A page in the sidebar, off by default.** It says whether all panels run well today and which one needs a look. Further tabs show the energy of every panel over up to 30 days, how good the forecast was, and the learned shade as a map of the sky. Everybody who is signed in can open it, only administrators can change something. Switch it on under *Settings → Devices & services → Bright Side → Configure → Show in the sidebar*.
- **Arrange the house once for all cards.** Where the automatic layout is not right, drag panels and add dormers, chimneys, roof windows and facades, on the page under *Setup → Arrange the house* or for a single card in its visual editor.
- **What is certain looks different from what is not:** measured in full colour, expected pale, unknown hatched. A missing value is never drawn as zero.
- **Open windows stay current.** Changes to the house appear at once, also on the tablet on the wall. From the next update on, windows with the card or the page load the new version by themselves after the restart of Home Assistant, but not while somebody uses them or has unsaved changes.

#### Fixed

- **Direct, diffuse and global irradiance with a low, clear sun,** above all below about 20°. There was far too much light in total and too little direct sun on the facades. Every plant is affected, most of all in winter and in the morning and evening. Against a weather station the error of such hours fell from 43 % to 13 %.
- **Expected power and performance of the panels,** above all on walls and on surfaces facing away from the sun.
- **Clear-sky index and suggested efficiency** no longer read too high in winter.

#### Changed

- **Learned shading, weak panels and the suggested efficiency start over once** after this update, because they were learned from the wrong light. Shading returns bit by bit, for every position of the sun after two sunny days. The suggested efficiency needs clear hours with a higher sun, after a winter update that can take until spring. Thresholds and the comparison with a weather station stay. So does the hit rate, which for 30 days mixes facades measured in the old and in the new light.
- **Panels keep your numbering.** A panel whose sensor is called *Roof Panel 1.2* is now *Panel 1.2* everywhere; before it was *Panel 2* on one surface and *Panel 1 2* on another. Entity IDs and history stay. Only templates that read the attribute `panels` of a forecast sensor, or `panels` and `loss` of *Weak panel*, need the new names.
- **Less is concluded from a very low sun.** Below 5° the clear-sky index is *unknown*, and below 6° no shading is learned and no panel is judged as weak.

#### Under the hood

- What a cloudless sky delivers, and how strong the sun can be at most, now comes from a year of measurements at 83 public weather stations; numbers are in [`docs/validation.md`](https://github.com/chriguschneider/hass-bright-side/blob/master/docs/validation.md).
- Card and page are part of the integration and load nothing from the internet.

## [v0.1.0-beta.1] — 2026-12-31

![Two houses under equally bright skies. In the sun, one side of the roof delivers 1969 W and the other 254 W: there is direct sun on the south windows and Shade is on. Under clouds both sides deliver 1094 W: no direct sun, and Shade is off.](https://raw.githubusercontent.com/chriguschneider/hass-bright-side/master/docs/images/sun-or-sky.png)

**Your solar panels know which side of the house the sun is on.** Bright Side reads it out of them: how much light comes from the sun, how much from the sky, and which windows need shade. A bright grey day no longer closes the blinds. If you like, it also forecasts your solar yield.

**This is a beta**, the very first version, for people who have panels facing at least two directions and like to test. In *Settings → Marketplace* (HACS before Home Assistant 2026.11) add `https://github.com/chriguschneider/hass-bright-side` under *Custom repositories*, choose *Include pre-releases* in its ⋮ menu and install it. Tell me what looks wrong in the [issues](https://github.com/chriguschneider/hass-bright-side/issues).

**What you need to do:** restart Home Assistant after installing, add the integration *Bright Side*, then add your panel surfaces and the facades that interest you.

### Details

Needs Home Assistant 2026.2.0 or newer. Values, entity names and options may still change between beta versions.

#### Light and shade

- **Sun and sky, separated.** Direct, diffuse and global irradiance in W/m², sunshine now and hours of sunshine today, all measured by the panels.
- **Every facade and roof window.** Direct sun on it, and *Shade* when that passes a threshold: one for summer, one for winter, both adjustable.
- **It says when it does not know.** *Irradiance valid* turns off and gives the reason: missing data, a throttled plant, or a sun position that does not allow it.

#### Panels

- **One power sensor per surface, or one per panel.** With single panels, Bright Side learns which one is shaded at which position of the sun and compares each with what it should deliver. A surface with one sensor is calculated as one large panel.
- **Weak panel.** A problem sensor per surface names a panel that delivers less than half of what its neighbours do on three sunny days in a row. Shade that is learned is not reported.
- **Suggested efficiency** per surface, from clear hours without shade, so you do not have to guess it. Unknown until 20 such hours are collected.
- **What was learned stays.** It survives a restart, a renamed sensor and, if you say so in the form, a replaced one. A surface whose direction, tilt, rated power or efficiency you change learns its shading anew.

#### Forecast (optional, off by default)

- **Two sources:** Open-Meteo, or the MeteoSwiss integration without a request of its own. The last forecast stays while the source is down, also across a restart.
- **Yield** of today, the rest of today and tomorrow, for the plant, every surface and every panel. It can be chosen in the Energy dashboard, and the attribute `watts` holds the curve in 15-minute steps.
- **Sun per facade:** the next three hours, when it first reaches the threshold, and the peak of today and tomorrow.
- **Corrected by your panels:** the next hours move towards the light measured now, fading out within six hours.
- **It keeps score:** the error of yesterday and of 30 days, how often sun was announced correctly, and a cautious yield (`cautious`) for days when too much hope is expensive, from 20 scored days on.

#### Weather station (optional)

- **A check of your setup:** choose a sensor with the global radiation of a station nearby and see how far the light of the panels is off, today so far and yesterday.

#### Known limits

- Snow on the panels is not detected yet ([#17](https://github.com/chriguschneider/hass-bright-side/issues/17)).
- Throttling is only noticed when a full battery causes it and battery charge, PV input and inverter output are configured.
- Forecast and light are less accurate in winter; numbers are in [`docs/validation.md`](https://github.com/chriguschneider/hass-bright-side/blob/master/docs/validation.md).

[Unreleased]: https://github.com/chriguschneider/hass-bright-side/compare/v0.1.0-beta.3...HEAD
[v0.1.0-beta.3]: https://github.com/chriguschneider/hass-bright-side/releases/tag/v0.1.0-beta.3
[v0.1.0-beta.2]: https://github.com/chriguschneider/hass-bright-side/releases/tag/v0.1.0-beta.2
[v0.1.0-beta.1]: https://github.com/chriguschneider/hass-bright-side/releases/tag/v0.1.0-beta.1
