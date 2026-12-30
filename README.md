<h1 align="center">Solar Twin</h1>

<p align="center"><strong>Digital twin of a solar plant for Home Assistant: turns every panel into a light sensor and derives direct and diffuse sunlight, radiation per facade, shading demand and a PV forecast.</strong></p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <a href="https://hacs.xyz/"><img alt="HACS Custom" src="https://img.shields.io/badge/HACS-Custom-orange.svg" /></a>
  <a href="https://github.com/chriguschneider/hass-solar-twin/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/chriguschneider/hass-solar-twin/total" /></a>
  <a href="https://github.com/chriguschneider/hass-solar-twin/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/chriguschneider/hass-solar-twin/ci.yml?branch=master&label=CI" /></a>
  <a href="https://github.com/chriguschneider/hass-solar-twin/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/chriguschneider/hass-solar-twin" /></a>
  <a href="https://github.com/chriguschneider/hass-solar-twin/commits/master"><img alt="Last commit" src="https://img.shields.io/github/last-commit/chriguschneider/hass-solar-twin" /></a>
  <a href="https://buymeacoffee.com/chriguschneider"><img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00.svg" /></a>
  <a href="#ai-assisted-development"><img alt="AI Assisted" src="https://img.shields.io/badge/AI-assisted-2196F3.svg" /></a>
</p>

<p align="center">
  <a href="https://my.home-assistant.io/redirect/hacs_repository/?owner=chriguschneider&repository=hass-solar-twin&category=integration"><img src="https://my.home-assistant.io/badges/hacs_repository.svg" alt="Open in HACS" /></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/chriguschneider/hass-solar-twin/issues">Issues</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

## What it does

TODO(repo-standard): what someone gets from this, in plain words, before
any technical detail.

## Installation

### HACS (recommended)

1. Click **Open in HACS** above, or in HACS → ⋮ → *Custom repositories* add
   `https://github.com/chriguschneider/hass-solar-twin` as type *Integration*.
2. Download **Solar Twin** and restart Home Assistant.
3. Settings → Devices & services → **Add integration** → *Solar Twin*.

### Manual

Copy `custom_components/solar_twin/` into your Home Assistant
`config/custom_components/` folder and restart.

## Configuration

TODO(repo-standard): options, entities, examples.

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
