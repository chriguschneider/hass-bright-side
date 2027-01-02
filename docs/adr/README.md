# Architecture Decision Records

Short, dated records of decisions that shape this repo. They exist so a
later change (human or AI) does not silently undo a deliberate call.

## When to write one

Write an ADR when a change:

- adds a **new upstream endpoint, dataset, host or runtime dependency**,
- changes a **budget** (request cadence, traffic, bundle size, ...),
- adds a **platform**, a **public config/option key** or a public API,
- adds or moves a **quality gate** (a CI job, a lint rule, a coverage
  floor),
- introduces a **new architectural pattern** or breaks a module boundary,
- **deviates from an existing accepted ADR**.

Skip it for bug fixes that keep the contract, refactors inside a module,
added test coverage, and prose/style tweaks.

## How

1. Copy [`template.md`](template.md) to `NNNN-short-slug.md` (next free
   number).
2. Fill in Context, Decision, Consequences. Keep it to a screen.
3. Land it in the same PR as the code it describes, and add it to the
   index below.

## Changing an accepted ADR

Do not rewrite it. Append a section and keep the original text:

```
## Amendment YYYY-MM-DD (#issue)

What changed and why. Decided by: <owner | ADR-NNNN>.
```

A decision that reverses the ADR gets a new ADR, and the old one's status
becomes `Superseded by ADR-NNNN`.

## Index

- [0001 — Quality gates, release process and agent automation from repo-standard](0001-quality-gates-and-agent-automation.md)
- [0002 — Read only, no real house in the repo, a core without Home Assistant](0002-scope-privacy-and-a-pure-engine.md)
- [0003 — Direct and diffuse light by least squares over the surfaces](0003-light-from-panels.md)
- [0004 — The panel is the smallest unit, the surface a group of panels](0004-the-panel-is-the-smallest-unit.md)
- [0005 — Weather sources are pluggable and optional](0005-weather-sources-are-pluggable.md)
- [0006 — Open-Meteo is the first weather source](0006-open-meteo-as-the-first-weather-source.md)
- [0007 — MeteoSwiss is read through its integration](0007-meteoswiss-through-its-integration.md)
- [0008 — Forecast energy as sensors and for the Energy dashboard](0008-forecast-energy-and-the-energy-dashboard.md)
- [0009 — Hit rate of the forecast](0009-hit-rate-of-the-forecast.md)
- [0010 — Compare the light with a weather station](0010-compare-with-a-weather-station.md)
- [0011 — The card draws the house from what the integration knows](0011-the-card-shows-the-house.md)
- [0012 — An optional page in the sidebar, built on the card](0012-a-page-in-the-sidebar.md)
- [0013 — Bright Side becomes the energy centre of the house, in stages](0013-energy-centre-in-stages.md)
- [0014 — Bright Side keeps a history, and can fetch the past](0014-a-history-of-its-own.md)
- [0015 — House, grid, battery and prices, each of them optional](0015-house-grid-battery-and-prices.md)
- [0016 — A suggestion when to keep, sell or charge the battery](0016-a-suggestion-for-the-battery.md)
