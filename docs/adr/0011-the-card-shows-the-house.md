# ADR-0011: The card draws the house from what the integration knows

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

Which panel is shaded, and where on the roof it is, cannot be seen in a list
of sensors (#80). Cards that show a panel layout exist, but every panel has to
be placed and linked to its sensor by hand. Bright Side knows azimuth, tilt
and the panels of every surface already, and most owners number their panels
by row and column.

## Decision

**A card ships with the integration**, in `frontend/`: plain ES modules, no
build step, nothing from npm. `package.json` exists only for its tests.

**The layout is automatic, arranging is a correction.** A plant must be
recognisable without opening the editor (`layout.js`):

- The house is turned so that its walls run straight and its sunny side is at
  the bottom (see below).
- Roofs lie around the ridge, walls outside of them, flat surfaces to the
  right. Without a pitched roof the flat one is the house.
- Labels (ADR-0004) with a row and a column are believed, with row 1 at the
  eaves and column 1 on the left. Missing numbers stay empty. Everything else
  is counted through and broken into even rows.

**Only what differs is stored, in the card configuration**: a dashboard can be edited, copied and undone, and dashboards in
YAML mode can use it too. Surfaces and facades are found by ID or name, and the
editor writes the ID, so that an arrangement survives a new name. One written by
name stays valid, and the next change in the editor turns it into IDs. Panels are
found by their label, which stays when a sensor is renamed or replaced (ADR-0004). Places are
rows and columns of the numbering, not coordinates of the drawing. A facade has
no place to store: its direction decides the side it stands on. It can only be
hidden. A card
without an arrangement of its own follows the one the integration stores for
the whole house (ADR-0012).

**`bright_side/layout`** is a websocket command that returns surfaces, panels,
facades and their entity IDs. Everybody who can open a dashboard may call it,
so it returns no location and no readings. `bright_side/shading` adds what was
learned about every panel; correcting that is for administrators (ADR-0004).
`bright_side/forecast` returns what every panel should deliver during the rest
of today and how much direct sun every facade should get, in quarters of an
hour. The forecast sensors know surfaces only, not panels. `complete` says whether
that is all of the day that is left, by the rule of the sensor for the rest of today.
The answers are internal to the card and may change with any version, with one
exception: `frontend` in the answer of `bright_side/layout` (see below).

**The sunny side is at the bottom**, so that the sun runs along the lower edge
wherever the house stands. The largest roof decides, or the largest wall when
there is no roof:

- Within 60° of the direction of the equator its own azimuth points down.
- Otherwise (a roof to the east, a north roof in Europe, a flat roof laid out
  any way) it is the side of the same house that is nearest to the equator.
- Between the tropics the sun passes on both sides, so a main roof facing the
  other pole points down as well.
- `rotate` turns the result by quarters, for an owner who sees the house from
  the other side.

**The edge of the tile is the dial of the day** (`edge.js`). The sun stands
where a line from the centre of the house in its true direction meets the
edge; the letters of the compass follow the same rule. Line, letters and
content have their own distance from the edge, so they cannot collide at any
size of the tile. The part of the day that is over is orange. The sun is the
slider: back as far as sunrise with what was measured, ahead as far as sunset
with what is expected, and it glides back to the present when it is let go.
What is only expected looks like it: "about" in front of the energy, 38 % of the
colour. Without a forecast the present is the last stop. Two exceptions to
the true direction:

- When the sun passes within 10° of the zenith, its direction stands still for
  hours and then jumps. It is then drawn as if the house stood 10° away from
  the zenith, which spreads the day out.
- When the sun does not set, the line covers the calendar day; when it does
  not rise, there is no line. At night a moon stands in the direction of the
  sun below the horizon. It is a sign for the night, not the moon in the sky.

**The card names three times and no more**: now (or the time dragged to)
beside the sun, sunrise and sunset in the line itself, beyond its ends. A
letter of the compass gives way to them.

**The colour of a facade says how strongly the sun hits it** (`glow` in
`values.js`): nothing up to 15° above the plane of the wall, all of it from
60° on, times the direct light, which counts in full from 240 W/m² across the
beam. The light of the sky is not in it: under clouds a wall is pale, however
bright it is. The angle is the true one in space, so a high summer sun colours
a south wall only faintly. The pop-up gives the W/m².

**The tile shows, a tap explains.** A tap opens a pop-up about what was
tapped and never changes the tile. It is a native `<dialog>` in the style of
Home Assistant, because its own dialog elements are not public and change. It
is opened through Home Assistant's dialog manager (`show-dialog`), which gives
the back gesture its meaning.

**Certain, expected and unknown look different everywhere** (`chart.js`,
`picture.js`): measured is filled, expected is pale, unknown is hatched, and now
is a red line with a dot. So hatching is not free for anything else:

- A panel in a **known shade** is darker and has a small shade symbol.
- A **weak** panel keeps its colour and gets a small orange triangle in its top
  corner. It has no frame: a frame would say that it was chosen. Weak is what
  the sensor for weak panels (ADR-0004) or the list of the page (ADR-0012)
  names, never a difference of one moment: a panel in the shadow of a chimney
  for an hour is healthy. That difference is said in neutral words.
- A panel or facade whose sensor reports nothing in the light is hatched. At
  night nothing is missing, and neither in a quarter of an hour with the sun below
  5° or with next to nothing expected: inverters sleep then, and the chart stays
  blank.

**What cannot be undone asks first, what can be undone happens at once**
(`look.js`). Calling a shade normal and learning it again both overwrite what was
learned, so both ask, with what will happen and two buttons that say what they do.
Taking something out of the arrangement offers *Undo*.

**Two looks, one structure.** `look` changes corners, frames and the way the
pop-up opens, nothing else. On a narrow screen it comes from below in both.

**The editor has the areas of all cards of this family**: *What it shows*, *How it
looks*, *What is on it*. What is closed says in one line what is set.

**The colours are those of the icon** (`colors.js`): blue for panels and
everything at rest, orange for what the sun gives, yellow for the sun itself and
nothing else. Each is a
CSS custom property with a default, so a theme can change it. What can be pressed
has the primary colour of Home Assistant on a dashboard, because cards of others
stand beside it. Text has the
colour of the theme and is never yellow or orange, which would be hard to read
on white. Whether the card is light or dark is decided from the background it
really has, then from Home Assistant, not from the operating system. What
matters is never told by colour alone.

**No number is invented.** Without a forecast there is no bar and nothing
"to come", and neither when the forecast ends before the day does. A gap in the recorded values is bridged for the energy of the day,
but is hatched in the chart. The estimate of the morning is the one the
recorder holds for sunrise, or is left out.

**Values come from states, the past from the recorder** through Home
Assistant's own commands. The integration stores none of it for the card.

**The files are served from a folder named after their content**
(`card.py`). The modules import each other by relative path; a version in the
address of the first one would leave browsers with old versions of the rest.

**An open window loads itself anew after an update** (`fresh.js`). A tablet on
the wall is never reloaded by anybody and would run old code against a new
integration for weeks. The answer of `bright_side/layout` names the folder the
files are served from now, as `frontend`. A module knows its own folder from its
address. When the two differ, the window is loaded anew:

- The folder is compared, not the version. It changes with every file, so nothing
  has to be kept in step at a release, and it changes only with the restart that
  serves the new files. The version in the files would differ from the moment of
  the update on, when a reload does not help yet.
- Once for every folder, remembered in `sessionStorage`. When the old files come
  again all the same, a notice with a button is left.
- Not while somebody uses the window: within a minute of the last touch, with the
  cursor in a field, in a dashboard that is being edited, with the editor open, or
  with an arrangement that is not saved. Then the same notice.
- Only when the new files can be had at that moment. A window loaded anew while Home
  Assistant restarts would show an error of the browser until somebody comes.
- Pages in the caches of the service worker are dropped first. Home Assistant may
  answer with the page from before the update, which names the old files.

Code that is already in a browser reads `frontend`. The field must never be renamed
or removed.

## Consequences

- The keys of the card configuration are public: renaming one breaks
  dashboards. `slider` has no effect and is accepted.
- `manifest.json`, `const.py`, `CARD_VERSION` and `package.json` carry the same
  version (`tests/test_metadata.py`, `tests/card.test.js`).
- The position of the sun is calculated in `day.js` as well as in
  `engine/sun.py`; a test holds the two together.
- Names and states are written with `textContent`, never as markup.
