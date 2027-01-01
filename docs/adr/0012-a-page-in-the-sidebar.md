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

**The verdict looks at the whole day** (`page-review.js`). The card marks a
panel that is weak at this moment, which a cloud can do. The page asks for half
an hour of it, in quarters of an hour in which the best panel of the surface
delivers at least 50 W. What the card marks right now is listed as well. A
shade that is known is no reason, and neither is one right beside a known one,
because a shadow does not end where the grid of the map does.

**No verdict without light.** At night before sunrise, on a dark day, without
single panels or without values, the page says why there is none. After sunset
the verdict of the day stays.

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
  the page links there.
- A panel in a shade that is not learned yet needs a look on sunny days, until
  the shade is learned or an administrator calls it normal.
