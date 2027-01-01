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

**Every tab has an address** (`/bright-side/panels`), so that the back button,
a reload and a bookmark work. With more than one plant the address also names
the plant, and a picker appears.

**The page looks like its sisters.** The integrations of this family share the
frame of their pages, so that one who knows one finds the way in all of them:

- A header with the coloured icon, the name and round tabs with a symbol each,
  at most five. *Today* is the first, *Setup* with the cogwheel the last. Where
  Home Assistant hides its sidebar, or the page is narrower than 860 px, the
  tabs are at the bottom. The width is that of the page, not of the window:
  the sidebar may take a third of it.
- *Today* begins with one sentence about how things are, then *Needs you* when
  there is something, then the rest. On a phone *Needs you* lists two panels and
  a button for more, so that the house is not pushed out of reach.
- Light blue with a check is fine, orange with an exclamation mark is a hint,
  red with a cross is a problem: no panel reports although it is light, or Home
  Assistant is out of reach. Grey with a stroke is for nothing to say. The sign
  says the same as the colour. Yellow belongs to the sun.
- What can be used has the blue of the icon (`bright-side-panel-color`). The page
  sets `--primary-color` to it for everything inside. On a dashboard the card and
  its editor keep the colour of Home Assistant.
- Text of 13, 15 and 18 px, spaces of 4, 8, 16 and 24 px, corners of 16 px, round
  buttons at least 44 px high, content of at most 1240 px. What a phone covers is
  kept free.
- A tab without anything to show has the icon, a sentence and, for who may use
  it, a button.

The tabs are links in a `nav`, not a `tablist`: each has an address, and can be
opened in a new window.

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
  ID. What belongs to a surface or panel that is gone is left out.
- What is saved is checked strictly, what is read from the store is not: a part that
  this version does not know or cannot read is left out, and everything beside it
  stays. The file keeps it until somebody saves, so going back a version and forward
  again loses nothing.

**Facades are added in the picture, through the config flow.** Every side of the
house without one offers a place, and its direction is known from the turn of the
house (`azimuthOf` in `layout.js`). The editor sends what the dialog of Home
Assistant sends (`facades.js`): `config/config_entries/subentries/flow` to add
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
- **An arrangement that is not saved yet outlives the page** (`page-setup.js`). Home
  Assistant builds the page anew when somebody comes back to it. A reload of the
  browser loses it.

**The verdict looks at the whole day** (`page-review.js`). The card marks a
panel that is weak at this moment, which a cloud can do. The page asks for half
an hour of it, in quarters of an hour in which the best panel of the surface
delivers at least 50 W. What the card marks right now is listed as well. A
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
