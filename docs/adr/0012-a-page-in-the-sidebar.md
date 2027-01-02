# ADR-0012: An optional page in the sidebar, built on the card

- **Status:** Accepted
- **Date:** 2027-01-01

## Context

The card (ADR-0011) answers what a glance at a dashboard can answer. Other
questions need more room (#83): which panel needs a look, how every panel did
last month, how good the forecast is, what was learned about shade. And the
house had to be arranged again for every card.

## Decision

**A page of its own, not more cards.** These questions belong together and
are asked now and then, not every day. As cards they would have to be found,
placed and sized by every owner. Home Assistant offers custom panels for this
(`panel_custom`), so nothing is patched.

Added with #180: single boxes of *Today* are also cards for a dashboard
(`custom:bright-side-tile-card`), for whoever wants one of them beside other
cards. They are drawn by the code of the page, take the colours of the theme and
lead to the page when it is in the sidebar. The cards of one plant share their
questions, at most once a minute and none while the window is hidden. The other
tabs stay on the page.

**Off by default.** The sidebar belongs to the owner, and everybody in the
house sees it. The option *Show in the sidebar* adds the page, and unloading or
removing the entry takes it away. Neither needs a restart. When the address
`/bright-side` is taken, a warning is logged and everything else goes on.

**Everybody who is signed in may look, administrators may change.** As with the
card: what is shown there is on dashboards anyway. Buttons that change
something are not drawn for others, and the commands behind them answer
`unauthorized`.

**The page is built on the card.** One card is on it all the time, visible on
the first tab. It reads the plant and the day, and its pop-ups explain a panel
wherever it is tapped. The tabs are drawn from what it knows
(`insight`), so the page and the card cannot contradict each other, and nothing
is asked twice. Past days are read from the hourly statistics when somebody
chooses them, and once a day at most.

**On the page the card shows surfaces, not panels** (`surfaces.js`, #117). *Today*
is for what somebody can act on, and a single panel is of interest only when it is
listed under *Needs you*. So the card there has one field per surface, and every
panel is under *Solar*. This differs from ADR-0011 in two ways, on the page only:

- A tap on a surface opens *Solar → Yield* and no pop-up, so a surface is a link
  with an address. Facades and the energy of today keep their pop-ups.
- The bar in a field is the energy until now, divided by that plus what
  `bright_side/forecast` expects of its panels for the rest of today. Without a
  forecast that reaches to the end of the day there is none.

The card on a dashboard keeps every panel. A card element from before an update
does so on the page too, until the window is loaded anew.

**Every tab has an address** (`/bright-side/panels`), so that the back button,
a reload and a bookmark work. With more than one plant the address also names
the plant, and a picker appears.

**The page looks like its sisters.** The integrations of this family share their
looks, so that one who knows one finds the way in all of them. The rules are in
[repo-standard](https://github.com/chriguschneider/repo-standard/blob/master/docs/home-assistant-design/README.md);
what they mean here:

- A header with the coloured icon, the name and round tabs with a symbol each,
  at most five. *Today* is the first, *Setup* with the cogwheel the last. Where
  Home Assistant hides its sidebar, or the page is narrower than 760 px, the
  tabs are at the bottom; up to 940 px they leave out their symbols. The width is
  that of the page, not of the window: the sidebar may take a third of it.
- *Today* begins with one sentence about how things are, then *Needs you* when
  there is something, then the rest. On a phone *Needs you* lists two entries
  and a button for more, so that the house is not pushed out of reach; exactly
  three are all shown, as the third takes no more room than the button. Their number
  is on the tab *Today*, whichever tab is open.
- Light blue with a check is fine, orange with an exclamation mark is a notice,
  red with a cross is a problem: no panel reports although it is light. A question
  mark with a dashed edge is for nothing to say, also when Home Assistant is out of
  reach; then the page says since when. The sign says the same as the colour.
- What can be used is blue (`--ha-family-accent`, which a theme can set for all of
  them). The page sets `--primary-color` to it for everything inside, and hands it
  to the pop-ups, which live outside of it. On a dashboard the card and its editor
  keep the colour of Home Assistant.
- A tab without anything to show has the icon, a sentence and, for who may use
  it, a button. What failed says why and can be tried again, in its own box.

The tabs are links in a `tablist`: each has an address and can be opened in a new
window, and the arrow keys, *Home* and *End* go through them.

**The morning's forecast is a number, not a line.** The forecast sensors hold the
latest forecast only, and their curves are not recorded. So the dashed line over
the hours that are gone is called *Latest forecast*, and *Estimated this morning*
is the one value the recorder has for sunrise. Recording the curves every day for
one line was not worth it.

**The setup is a list of areas** (`page-setup.js`), each with its address
(`/bright-side/setup/arrange`), what is set in one line, and a way back. Only the
house is arranged here. Surfaces, forecast and station show what is set and lead
to the settings of Home Assistant, which check and store it. There is no area for
shade: nothing can be set. Beside the list is the one switch that concerns the
page. Turning it off asks, because the page is gone with it. It sends what the
options dialog sends, with everything else as it was (`flow.js`).

**Open cards follow the plant.** `bright_side/changes` tells everybody who listens
that the plant, its arrangement or a learned shade was changed, and not what: the
card, the page and the editor then ask again. Without it a second window would
show a new facade minutes later. One subscription serves all cards of a window.
After a lost connection it is made anew and counts as a change, so that after a
restart a window also learns about new files (ADR-0011). On the page one notice
above all tabs says so; the card on it stays quiet.

**The arrangement of the house is stored once, in the integration**
(`arrangement.py`), in a store of its own beside the learned data. This adds to
ADR-0011, where the configuration of a card was the only place:

- It is the default for the page and for every card without an arrangement of
  its own.
- A card with one keeps it. The two are never mixed: a place that comes half
  from here and half from there could be understood by nobody.
- Only what differs from the automatic layout is stored, as in a card. An
  empty arrangement is the automatic one.
- The server checks it with the rules of the card, and stores surfaces by their
  ID. What belongs to a surface or panel that is gone is left out, also of what
  another window still has in its draft. A name nobody has is refused.
- What is saved is checked strictly, what is read from the store is not: a part that
  this version does not know or cannot read is left out, and everything beside it
  stays. The file keeps it until somebody saves, so going back a version and forward
  again loses nothing.

**Facades are added in the picture, through the config flow.** Every side of the
house without one offers a place, and its direction is known from the turn of the
house (`azimuthOf` in `layout.js`). The editor sends what the dialog of Home
Assistant sends (`facades.js`, `flow.js`): `config/config_entries/subentries/flow` to add
and change, `config_entries/subentries/delete` to remove. So there is one way to
write a facade, with one check, for administrators only. The requests were read in
the source of Home Assistant 2026.2 and 2026.12. Opening that dialog itself from
here is not possible, it is not public. A command of our own was not added, it
would have been a second way to write the same thing.

- The editor shows facades, hidden ones as an outline. Hiding belongs to the
  arrangement (`hidden_facades`) and is saved with it. Name, direction and tilt
  belong to the integration and hold at once.
- Every change reloads the entry. The editor asks until the plant answers with the
  change, then an event of the window lets every card on the screen read it again.
- **The page stays in the sidebar while its entry reloads** (`kept` in
  `page.py`). Home Assistant leaves a page that is gone for a moment.
- **An arrangement that is not saved yet outlives the page and its areas** (`page-arrange.js`). Home
  Assistant builds the page anew when somebody comes back to it. A reload of the
  browser loses it. *Discard* works at once and can be undone. When somebody else
  saves another arrangement meanwhile, the page says so, and *Save* asks before it
  takes the place of that one.

**The verdict looks at the whole day** (`page-review.js`). A panel can be weak
for a moment because of a cloud. The page asks for half an hour of it, in
quarters of an hour in which the best panel of the surface delivers at least
50 W. A panel that is weak right now is listed as well, and the card on the
page marks what is listed. A
shade that is known is no reason, and neither is one right beside a known one,
because a shadow does not end where the grid of the map does.

**A shade is offered as normal only when it can be measured** (`canAccept` in
`values.js`): the sun is above the lowest row of the map and shines on the front of
the panel. The pop-up, *Shade* and *Today* share this condition. That the light is
strong enough is known to the integration alone, which refuses with a reason (ADR-0004).

**No verdict without light.** At night before sunrise, on a dark day or without
two panels to compare, the page says why there is none. After sunset the verdict
of the day stays. A surface with one sensor cannot be compared, but it is listed
when it is silent in the light. A weak panel is reported from the first day on:
there is no time in which the page only learns.

**The map of the shade** shows every position the sun reaches in front of a
surface within a year, so *not learned yet* differs from *never*. The strength
of a shade is the size of the square, not its colour alone, and the strongest
is also said in words.

**The tab Weather, and what it may change** (`page-weather.js`, #149). It is
there when the plant has a facade. The one thing it changes are the two shading
thresholds, through their `number` entities and the action `number.set_value`,
as a dashboard would; no command of our own. The sliders are drawn for
administrators only, others see the values. That is the rule of the page, not a
lock: Home Assistant lets every user who may control an entity call its action.
Blinds are not moved (ADR-0013).

- *Shade now* is the state of the facade's shading sensor and nothing else, so
  page and automations cannot disagree, in the dead band neither. The page
  takes only *later today* and *until about* from `bright_side/forecast`, with
  the same release share as `engine/demand.py`.
- `bright_side/page` also names the two numbers, the threshold sensor and the
  sensor of the sunshine of today, and says which season holds: none of that can
  be read from a state. The season entity is not named.
- The hours of sun of past days are the daily change of that sensor in the
  long-term statistics. Hours of sun *expected* are not shown: the forecast
  answer carries no direct normal irradiance.

**`bright_side/page`, `bright_side/score` and `bright_side/arrangement/set`**
are internal to the page and may change with any version. They name neither the
weather entity nor the station, which are often called after the place they
stand for (ADR-0002).

**The code is loaded when the page is opened**, from the same folder as the
card. Dashboards do not load it (`tests/page.test.js`). The form of the editor
is replaced by one of plain HTML (`page-form.js`): `ha-form` exists only after
Home Assistant has loaded a dashboard editor.

## Consequences

- Removing the entry also removes the arrangement.
- A card in YAML with `surfaces: {}` or `rotate: 0` counts as arranged, which
  is the way to the automatic layout when the house has another one.
- Surfaces, sensors and sources are still set up under *Devices & services*;
  *Setup* links there. So is a second facade on the same side of the house.
- When Home Assistant changes its requests for config flows, adding a facade here
  fails with a message, and the way under *Devices & services* remains.
  `tests/test_page.py` sends the same requests to the installed version.
- A panel in a shade that is not learned yet needs a look on sunny days, until
  the shade is learned or an administrator calls it normal.

## Amendment 2027-01-02 (#122)

The verdict comes from several days and no longer from today alone. This
replaces *The verdict looks at the whole day*, and in *No verdict without light*
everything about the verdict: half an hour of a single day listed panels that a
chimney or a passing shadow had made weak, with nothing anybody could do.
*Needs you* is now what `bright_side/page` lists (`engine/attention.py`): a
panel without energy for three days that count, or weak for days without shade
as the reason, each with what can be done about it. Before three days count, and
with an integration that does not send the list, there is no verdict. A single
panel has none and no box for it. What the page still judges by itself is the
present: whether any sensor reports at all. Decided by: owner.

## Amendment 2027-01-02 (weather source and station, #152)

*Setup* chooses the weather source and the station (`page-inputs.js`), through the
options dialog like the switches.

- **The dialog is also how the page reads.** `bright_side/page` names neither the
  weather entity nor the station, and that stays. An administrator's page opens the
  options dialog, reads the values of its forms and closes it. Nothing is stored,
  as the last form is never answered.
- **All forms or nothing.** Every form gets its own values, and Home Assistant
  stores after the last one. A dialog that fails in between is closed.
- **Nobody is overwritten silently.** What is sent is compared with what the dialog
  says now. If that is not what the page showed, nothing is sent and the page shows
  the new value.
- **The words of the dialog are the words of the page** for errors: the page takes
  them from the translations of the integration.
- **A station must measure in W/m²** (ADR-0010). The selector only filters its own
  list, so the flow checks the unit when a station is chosen. One that is stored
  already does not block the other options.
- **A source is suggested, never chosen** (ADR-0005), and Open-Meteo is chosen only
  after a question that says what is sent (ADR-0006).
- *Data*, whether the inputs deliver, is at the top of *Setup* and not on *Today*
  any more: what needs somebody is under *Needs you*.

Decided by: owner (#152).

## Amendment 2027-01-02 (tab Solar, #165)

The tabs *Panels*, *Shade* and *Forecast* are one tab *Solar* with the views
*Yield*, *Shade* and *Forecast* (#137). The addresses are `/bright-side/solar`,
`/bright-side/solar/shade` and `/bright-side/solar/forecast`; the old ones, such
as `/bright-side/panels`, still open the same view. The forecast of the evening
before is now recorded and drawn, and *Estimated this morning* left *Today*
(ADR-0014 replaces *The morning's forecast is a number*). Weather source and
station are chosen under *Setup* (amendment #152), not under *Devices &
services*. Decided by: owner (#165).

## Amendment 2027-01-02 (roofs, panels and facades, #152)

*Setup → Surfaces and sensors* adds, changes and takes out roofs and facades
(`page-surfaces.js`), through the same flows as the dialogs of Home Assistant.
Only the efficiency, the horizon and *Use for the light calculation* of a surface
are still set there.

- **Everything has an address:** `/bright-side/setup/surfaces/roof/<id>`, with
  `facade` for a facade and `new` in place of the ID for one that is added. The ID
  of a plant comes last, as everywhere.
- **What was learned belongs to a panel, not to its sensor** (ADR-0004). When
  sensors were taken out and others chosen, the flow asks for every new one whether
  it replaces a panel. The page asks that question with nothing chosen beforehand:
  *new* is what the dialog begins with, and it would cost the panel its shade.
- **The rated power follows the number of panels.** It is stored for the whole
  surface, so one panel more would make every other one a weaker panel, and its
  learned shade would start again. The page scales it until somebody types one.
  What it sends is not rounded to whole watts for the same reason.
- **Saving asks only where something learned is lost,** and says what: another
  direction, tilt or power per panel starts the shade again; a panel or a roof that
  is taken out loses its shade, its entities and its own days, while its energy stays
  in the total of the plant (ADR-0014).
- **A question takes time.** Before the last form is sent the page reads the
  surface again, and stores nothing when somebody changed it meanwhile. The same
  holds before something is taken out.
- **Counting from right to left** is part of the arrangement and stored with it, on
  top of what is stored at that moment. While an arrangement is not saved yet the
  row leads there, because saving that one later would undo the change.
- **The first roof can be added without a house to show.** A plant without surfaces
  has this area and nothing else of *Setup*.

Decided by: owner (#152).

## Amendment 2027-01-02 (step by step, #153)

*Setup* has two views, *Overview* and *Step by step* (`page-steps.js`), as the
shared design describes. This changes *Off by default* for new plants only.

- **A new plant is asked about the sidebar** in the one form of the setup, and the
  answer is on unless somebody changes it: without the page there is nothing to
  lead through the rest. A plant that exists keeps what it has, and the option
  still counts as off where it was never set.
- **A new plant opens step by step**, when the page is opened from the sidebar and
  the plant has no surface. Everything else opens as before; a plant that exists
  can choose the view at the top of *Setup*.
- **A step is an area of the overview** with a sentence on what it is for. Nothing
  is built twice, and a step saves as its area does. A further one is one entry in
  the list of the steps.
- **Done is read from the plant**, so it also holds after a change elsewhere: a
  roof, panel sensors on every roof, an arrangement, a facade, a weather source,
  older days. The last 35 days are read without being asked for, so only older
  ones, or a run, count as fetched. That a step was left out is remembered in the
  browser: it is a wish about the list, not a setting of the plant.
- **Every step has an address** (`/bright-side/setup/start/house`), also what is
  opened in it. `/bright-side/setup/start` goes on at the first open one.

Decided by: owner (#153).

## Amendment 2027-01-02 (tab Energy, #159)

The tabs are *Today*, *Solar*, *Energy*, *Weather* and *Setup*, the new one at
`/bright-side/energy`, with its area of the setup at `/bright-side/setup/energy`.

- It is there with the first sensor for house, grid or battery, for everybody
  who may read the page. `bright_side/page` says nothing about it: the page asks
  `bright_side/energy` beside it, and an integration without that command has no
  tab and is no failure.
- It reads that one command and nothing else (ADR-0015). Past days are sums, so
  they have no picture by the hour.
- The setup shows what is set and leads to the options of Home Assistant; there
  is no form of its own.

Decided by: owner (#159).
