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

- The house is turned so that its largest roof faces a side of the picture.
- Roofs lie around the ridge, walls outside of them, flat surfaces to the
  right. Without a pitched roof the flat one is the house.
- Labels (ADR-0004) with a row and a column are believed, with row 1 at the
  eaves and column 1 on the left. Missing numbers stay empty. Everything else
  is counted through and broken into even rows.

**Only what differs is stored, in the card configuration**, not in the
integration: a dashboard can be edited, copied and undone, and dashboards in
YAML mode can use it too. Surfaces are found by name or ID, panels by their
label, which stays when a sensor is renamed or replaced (ADR-0004). Places are
rows and columns of the numbering, not coordinates of the drawing.

**`bright_side/layout`** is a websocket command that returns surfaces, panels,
facades and their entity IDs. Everybody who can open a dashboard may call it,
so it returns no location and no readings. Its answer is internal to the card
and may change with any version.

**Values come from states, the past from the recorder** through Home
Assistant's own commands. The integration stores nothing for the card.

**The files are served from a folder named after their content**
(`card.py`). The modules import each other by relative path; a version in the
address of the first one would leave browsers with old versions of the rest.

## Consequences

- The keys of the card configuration are public: renaming one breaks
  dashboards.
- `manifest.json`, `const.py`, `CARD_VERSION` and `package.json` carry the same
  version (`tests/test_metadata.py`, `tests/card.test.js`).
- The position of the sun is calculated in `day.js` as well as in
  `engine/sun.py`; a test holds the two together.
- Names and states are written with `textContent`, never as markup.
