# ADR-0002: Read only, no real house in the repo, a core without Home Assistant

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

The calculation started as Home Assistant templates for one house: several
hundred lines of Jinja that could not be tested, with the layout of that house
written into them. Moving it into a public integration raises three questions:
what it may do, what may be published, and how it is tested.

## Decision

1. **It answers questions, it moves nothing.** No covers, batteries, heating
   or prices. Bright Side provides sensors, binary sensors and settings of its
   own; automations decide. Allowed platforms are read-only ones plus
   `number`/`select` for its own settings. It calls no service of another
   integration.
2. **No real plant in the repo.** No coordinates, addresses, entity lists,
   horizon files or recorded readings of a real house in code, tests,
   fixtures, docs, issues or examples. Tests use the invented plant in
   `tests/synthetic.py`. Aggregated error figures without place or layout are
   allowed (`docs/validation.md`). The location is read from Home Assistant at
   runtime and never stored in the config entry; diagnostics redact everything
   it could be derived from, including the sun position.
3. **The core is pure.** Everything in `custom_components/bright_side/engine/`
   uses the standard library only and imports nothing from outside that
   package. `tests/test_engine_is_pure.py` enforces it. No runtime
   requirements in `manifest.json`.
4. **Licences.** The repo is MIT. Code from GPL projects (Helios, Swiss Solar
   Forecast) is not copied or translated into it. Published formulas are
   fine and get their source in a comment.

## Consequences

The core can be replayed against private recordings outside the repo in
seconds, which is how every constant was checked. A feature that wants to
control something belongs in an automation or blueprint. A new weather source
needs an ADR of its own (ADR-0005).

## Amendment 2026-12-30 (#23)

"Calls no service of another integration" has one exception:
`weather.get_forecasts`, an action of Home Assistant that only returns data, for
the source in ADR-0007. Decided by: ADR-0007.

## Amendment 2026-12-30 (rename)

The integration was called Solar Twin (`solar_twin`) and is renamed to
**Bright Side** (`bright_side`) before its first release, so no public name has
to be kept and the code carries no migration. The name in the texts of the
ADRs was changed along with it, nothing else in them. It plays on a song from a
Monty Python film: a wink in the name only. No pictures, quotes or lyrics, and
no jokes in states, errors or logs. Decided by: owner.

## Amendment 2027-01-01 (humour on the page)

Short references beside a state are allowed on the page in the sidebar and in
its pop-ups, always next to the plain statement, and a switch in *Setup* (an
option of the entry) removes them. Nothing changes for errors, logs and
entities: no jokes there. No whole lines, no pictures, sounds or song lyrics.
The card on a dashboard has none. Decided by: owner.

## Amendment 2027-01-01 (energy centre)

Point 1 said "no prices" and "no batteries". Showing and calculating with
consumption, grid, battery and prices is allowed now, and so is a suggestion for
the battery. Moving something is still not; for the battery that takes an ADR of
its own. Points 2 to 4 stay as they are. Decided by: ADR-0013.
