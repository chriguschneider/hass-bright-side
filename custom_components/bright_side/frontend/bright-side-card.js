// Bright Side card: the house from above with every panel in its place.
// Shipped inside the integration and loaded on every dashboard by
// __init__.py, so there is nothing to add under Settings -> Dashboards ->
// Resources.
//
// Plain ES modules, no build step: what is committed is what the browser
// runs. Pure helpers are exported so vitest can test them in Node, where
// HTMLElement and customElements do not exist.

import { daylight, energyOf, loadDay, numberOf, STEP_MINUTES, sunAt } from './day.js';
import { layoutOf } from './layout.js';
import { cellKey, Picture, PICTURE_STYLE, tint } from './picture.js';
import { textFor } from './text.js';

export const CARD_VERSION = '0.1.0-beta.1';
export const CARD_TAG = 'bright-side-card';
export const EDITOR_TAG = 'bright-side-card-editor';

const REFRESH_MS = STEP_MINUTES * 60_000;
// A panel is called weak below this share of the best one of its surface, and
// only while there is enough light for the comparison to mean something.
const WEAK_SHARE = 0.65;
const WEAK_FROM = 50;
// Direct sun on a facade that colours its tile fully, W/m².
const FULL_SUN = 800;
const SUNSHINE = 10;

const OBSTACLES = ['dormer', 'chimney', 'window'];
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPair = (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);

/** Refuse a configuration the layout cannot draw, with a message that helps. */
export function validateConfig(config) {
  const fail = (what) => {
    throw new Error(`${CARD_TAG}: ${what}`);
  };
  if (!isObject(config)) fail('no configuration');
  if (config.surfaces !== undefined && !isObject(config.surfaces)) {
    fail('"surfaces" must list the surfaces by name');
  }
  for (const [name, changes] of Object.entries(config.surfaces ?? {})) {
    if (changes === null) continue;
    if (!isObject(changes)) fail(`"surfaces: ${name}" must be a list of settings`);
    const { columns, move, panels } = changes;
    if (columns !== undefined && !(Number.isInteger(columns) && columns > 0)) {
      fail(`"columns" of ${name} must be a whole number from 1 up`);
    }
    if (move !== undefined && !isPair(move)) fail(`"move" of ${name} must be [right, down]`);
    if (panels !== undefined && !isObject(panels)) fail(`"panels" of ${name} must be label: [row, column]`);
    for (const [label, place] of Object.entries(panels ?? {})) {
      if (!isPair(place) || !place.every(Number.isInteger)) {
        fail(`panel "${label}" of ${name} needs a place like [row, column]`);
      }
    }
  }
  if (config.obstacles !== undefined && !Array.isArray(config.obstacles)) fail('"obstacles" must be a list');
  for (const o of config.obstacles ?? []) {
    if (!isObject(o) || !OBSTACLES.includes(o.type)) fail(`an obstacle needs a "type": ${OBSTACLES.join(', ')}`);
    if (typeof o.surface !== 'string') fail(`a ${o.type} needs its "surface"`);
    for (const key of ['row', 'column', 'width', 'height']) {
      if (!Number.isFinite(o[key])) fail(`a ${o.type} needs a number for "${key}"`);
    }
    if (o.width <= 0 || o.height <= 0) fail(`a ${o.type} needs a "width" and "height" above 0`);
  }
  return { ...config };
}

/** Ask the integration what the plant is. */
export const loadPlant = (hass) => hass.callWS({ type: 'bright_side/layout' });

/** The cells of a surface: one per panel, or the surface as a whole. */
export function cellsOf(plant) {
  return plant.surfaces.flatMap((surface) => {
    const parts = surface.panels.length ? surface.panels : [{ ...surface, label: null }];
    return parts.map((part) => ({
      key: cellKey(surface.id, part.label),
      surface,
      label: part.label,
      power: part.power,
      shading: part.shading,
      performance: part.performance,
      rated: surface.peak_power / parts.length,
    }));
  });
}

/** Panels clearly below the best one of their surface. */
export function weakOf(cells, watts) {
  const best = new Map();
  for (const c of cells) {
    best.set(c.surface.id, Math.max(best.get(c.surface.id) ?? 0, watts.get(c.key) ?? 0));
  }
  const weak = new Set(
    cells
      .filter((c) => {
        const top = best.get(c.surface.id);
        const own = watts.get(c.key);
        return own !== null && own !== undefined && top >= WEAK_FROM && own < WEAK_SHARE * top;
      })
      .map((c) => c.key),
  );
  return { best, weak, compared: [...best.values()].some((v) => v >= WEAK_FROM) };
}

const STYLE = `
  :host { display: block; }
  .content { padding: 12px 16px 16px; color: var(--primary-text-color); }
  .row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; }
  .status { font-weight: 500; font-variant-numeric: tabular-nums; }
  .modes { display: flex; border: 1px solid var(--divider-color); border-radius: 18px; overflow: hidden; }
  button { font: inherit; color: var(--primary-text-color); background: none; border: 0; cursor: pointer;
    min-height: 36px; padding: 0 14px; }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .modes button[aria-pressed='true'] { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .link { color: var(--primary-color); padding: 0; min-height: 32px; }
  .time { display: block; margin-top: 4px; }
  .time input { width: 100%; accent-color: var(--primary-color); margin: 8px 0; }
  .facades { display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); gap: 8px; margin: 8px 0; }
  .facade { border-radius: 8px; padding: 6px 4px; text-align: center; min-width: 0; min-height: 0;
    border: 1px solid var(--divider-color); overflow-wrap: anywhere; }
  .facade b { display: block; font-weight: 500; }
  .facade span { font-size: 0.85em; }
  .details { min-height: 3.2em; line-height: 1.45; }
  .muted { color: var(--secondary-text-color); font-size: 0.9em; }
  [hidden] { display: none !important; }
  ${PICTURE_STYLE}
`;

/** An element with properties, attributes in `attributes`, and children. */
export function html(name, { attributes = {}, ...properties } = {}, ...children) {
  const element = Object.assign(document.createElement(name), properties);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  element.append(...children.filter((c) => c !== null && c !== undefined));
  return element;
}

const Base = globalThis.HTMLElement ?? class {};

export class BrightSideCard extends Base {
  static getStubConfig() {
    return {};
  }

  static async getConfigElement() {
    await import('./bright-side-card-editor.js');
    return document.createElement(EDITOR_TAG);
  }

  setConfig(config) {
    this._config = validateConfig(config);
    this._drawn = null;
    this._render();
  }

  set hass(hass) {
    const before = this._hass;
    this._hass = hass;
    if (!before) return void this._refresh();
    // Called on every state change in the house; only the plant matters here.
    const changed =
      before.locale !== hass.locale ||
      before.language !== hass.language ||
      this._watched?.some((id) => before.states[id] !== hass.states[id]);
    if (changed) this._render();
  }

  connectedCallback() {
    this._timer = setInterval(() => this._refresh(), REFRESH_MS);
    if (this._hass) this._refresh();
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._size?.disconnect();
    this._size = null;
    this._drawn = null;
  }

  getCardSize() {
    return 9;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  /** Read the plant and the day anew. The last good answer stays on screen. */
  async _refresh() {
    const hass = this._hass;
    if (!hass || this._loading) return;
    this._loading = true;
    try {
      const plant = await loadPlant(hass);
      if (JSON.stringify(plant) !== JSON.stringify(this._plant)) {
        this._plant = plant;
        this._cells = cellsOf(plant);
        this._watched = [
          ...this._cells.flatMap((c) => [c.power, c.shading, c.performance]),
          ...plant.surfaces.map((s) => s.weak_panel),
          ...plant.facades.flatMap((f) => [f.irradiance, f.shade]),
        ].filter(Boolean);
        this._drawn = null;
      }
      this._error = null;
    } catch (error) {
      if (!this._plant) this._error = error?.code === 'not_found' || error?.code === 'unknown_command' ? 'missing' : String(error?.message ?? error);
    }
    this._render();
    if (this._plant) {
      try {
        this._day = await loadDay(hass, {
          power: this._cells.map((c) => c.power).filter(Boolean),
          irradiance: this._plant.facades.map((f) => f.irradiance).filter(Boolean),
          shade: this._plant.facades.map((f) => f.shade).filter(Boolean),
        });
      } catch (error) {
        // Without the recorder the card still shows what is measured now.
        console.warn(`${CARD_TAG}: no values of today`, error);
      }
      this._render();
    }
    this._loading = false;
  }

  _number(value, digits = 0) {
    if (value === null || value === undefined) return '–';
    const language = this._hass.locale?.language ?? this._hass.language;
    return new Intl.NumberFormat(language, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  }

  _clock(time) {
    const { language, time_format: format } = this._hass.locale ?? {};
    return new Intl.DateTimeFormat(language ?? this._hass.language, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: this._hass.config?.time_zone,
      ...(format === '12' ? { hour12: true } : format === '24' ? { hourCycle: 'h23' } : {}),
    }).format(time);
  }

  _build() {
    const words = (this._words = textFor(this._hass.locale?.language ?? this._hass.language));
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    const card = html('ha-card');
    if (this._config.title) card.header = this._config.title;
    const content = html('div', { className: 'content' });
    card.append(content);
    root.replaceChildren(html('style', { textContent: STYLE }), card);
    this._size?.disconnect();

    const message = this._error
      ? this._error === 'missing' ? words('missing') : this._error
      : !this._plant ? words('loading')
      : !this._plant.surfaces.length ? words('noSurface')
      : null;
    if (message) {
      content.append(html('div', { textContent: message, className: 'muted' }));
      return false;
    }

    const layout = layoutOf(this._plant, this._config);
    const picture = new Picture(layout, words);
    const pick = (event) => {
      const key = event.target.closest?.('[data-cell]')?.dataset.cell;
      if (key) this._pick(key);
      return key;
    };
    picture.root.addEventListener('click', pick);
    picture.root.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && pick(event)) event.preventDefault();
    });

    const mode = (name) =>
      html('button', { type: 'button', textContent: words(name), onclick: () => {
        this._mode = name;
        this._render();
      } });
    const parts = {
      picture,
      status: html('div', { className: 'status' }),
      power: mode('power'),
      energy: mode('energy'),
      range: html('input', { type: 'range', attributes: { 'aria-label': words('time') } }),
      facades: html('div', { className: 'facades' }),
      details: html('div', { className: 'details', attributes: { 'aria-live': 'polite' } }),
    };
    parts.range.addEventListener('input', () => {
      const step = Number(parts.range.value);
      this._step = step > Number(parts.range.max) - 1 ? null : step;
      this._render();
    });
    parts.time = html('div', { className: 'time' }, parts.range);
    parts.tiles = this._plant.facades.map((facade) => {
      const tile = {
        facade,
        value: html('b'),
        advice: html('span'),
      };
      tile.element = html('button', { type: 'button', className: 'facade', onclick: () => this._more(facade.irradiance) },
        html('span', { textContent: facade.name }), tile.value, tile.advice);
      return tile;
    });
    parts.facades.append(...parts.tiles.map((t) => t.element));
    content.append(
      html('div', { className: 'row' }, parts.status, html('div', { className: 'modes', attributes: { role: 'group' } }, parts.power, parts.energy)),
      picture.root,
      parts.time,
      parts.facades,
      parts.details,
    );
    if (globalThis.ResizeObserver) {
      this._size = new ResizeObserver(([entry]) => picture.fit(entry.contentRect.width));
      this._size.observe(picture.root);
    }
    this._parts = parts;
    return true;
  }

  _pick(key) {
    this._chosen = this._chosen === key ? null : key;
    this._render();
  }

  _more(entityId) {
    if (!entityId) return;
    this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId } }));
  }

  _render() {
    if (!this._config || !this._hass) return;
    if (!this._drawn) this._drawn = this._build() ? 'plant' : 'message';
    if (this._drawn !== 'plant') return;
    const { _parts: parts, _words: words, _hass: hass, _cells: cells } = this;
    const energy = this._mode === 'energy';

    // The slider covers the light part of the day; its right end is now, also
    // hours after sunset.
    const light = daylight(this._day, cells.map((c) => c.power));
    const showTime = !energy && light && this._config.slider !== false;
    parts.time.hidden = !showTime;
    let step = null;
    if (showTime) {
      const end = Math.min(this._day.steps, light.last + 2);
      if (this._step !== null && this._step !== undefined) step = Math.max(light.first, Math.min(this._step, end - 1));
      parts.range.min = light.first;
      parts.range.max = end;
      parts.range.value = step ?? end;
    }
    const past = step !== null;
    const time = past ? this._day.start + step * REFRESH_MS : Date.now();
    const read = (id) => (past ? this._day.series[id]?.[step] ?? null : numberOf(hass.states[id]));

    const watts = new Map(cells.map((c) => [c.key, read(c.power)]));
    const kwh = new Map(cells.map((c) => [c.key, energyOf(this._day, c.power)]));
    const { best, weak, compared } = weakOf(cells, watts);
    // Colour by yield per rated watt: a whole surface is no better for being big.
    const most = Math.max(...cells.map((c) => (kwh.get(c.key) ?? 0) / c.rated), 1e-9);
    const values = energy ? kwh : watts;
    const digits = energy ? 2 : 0;
    const total = [...values.values()].reduce((a, b) => a + (b ?? 0), 0);

    if (!cells.some((c) => c.key === this._chosen)) this._chosen = null;
    parts.picture.setCells(new Map(cells.map((c) => {
      const value = values.get(c.key);
      const name = c.label ? words('panel', { label: c.label }) : words('whole');
      return [c.key, {
        text: this._number(value, digits),
        share: (value ?? 0) / c.rated / (energy ? most : 1),
        weak: !energy && weak.has(c.key),
        chosen: c.key === this._chosen,
        label: `${c.surface.name}, ${name}: ${value === null ? words('unknown') : `${this._number(value, digits)} ${energy ? 'kWh' : 'W'}`}`,
      }];
    })));

    parts.status.textContent = energy
      ? `${this._number(total, 1)} kWh`
      : `${past ? this._clock(time) : words('now')} · ${this._number(total)} W`;
    parts.range.setAttribute('aria-valuetext', past ? this._clock(time) : words('now'));
    parts.power.setAttribute('aria-pressed', String(!energy));
    parts.energy.setAttribute('aria-pressed', String(energy));

    this._renderSun(time, energy, read);
    this._renderDetails({ energy, watts, kwh, best, weak, compared, past });
  }

  _renderSun(time, energy, read) {
    const { _parts: parts, _words: words, _hass: hass } = this;
    const { latitude, longitude } = hass.config ?? {};
    const sun = !energy && Number.isFinite(latitude) ? sunAt(time, latitude, longitude) : null;
    const direct = parts.tiles.map((t) => read(t.facade.irradiance));
    parts.picture.setSun(sun, direct.some((v) => v >= SUNSHINE));
    parts.picture.root.setAttribute('aria-label', [
      words('picture'),
      !sun ? null : sun.elevation > 0 ? words('sun', { elevation: Math.round(sun.elevation) }) : words('noSun'),
    ].filter(Boolean).join('. '));
    parts.facades.hidden = energy || this._config.facades === false || !parts.tiles.length;
    parts.tiles.forEach((tile, i) => {
      const share = energy ? 0 : Math.min(1, (direct[i] ?? 0) / FULL_SUN);
      const state = this._step !== null && this._step !== undefined && !parts.time.hidden
        ? read(tile.facade.shade)
        : { on: 1, off: 0 }[hass.states[tile.facade.shade]?.state] ?? null;
      tile.element.style.background = tint(share);
      tile.value.textContent = `${this._number(direct[i])} W/m²`;
      tile.advice.textContent = state === null ? words('unknown') : words(state >= 0.5 ? 'shadeOn' : 'shadeOff');
      parts.picture.setBar(tile.facade.id, share);
    });
  }

  _renderDetails({ energy, watts, kwh, best, weak, compared, past }) {
    const { _parts: parts, _words: words, _hass: hass } = this;
    const cell = this._cells.find((c) => c.key === this._chosen);
    if (!cell) {
      const many = this._cells.some((c) => c.label);
      const summary = energy
        ? this._day && [...kwh.values()].some((v) => v !== null) ? null : words('noDay')
        : !many ? null
        : !compared ? words('dark')
        : !weak.size ? words('weakNone')
        : weak.size === 1 ? words('weakOne')
        : words('weakMany', { count: weak.size });
      const lines = [summary, words('tapPanel')].filter(Boolean).join(' ');
      if (parts.details.textContent !== lines) parts.details.replaceChildren(html('span', { className: 'muted', textContent: lines }));
      return;
    }
    const facts = [];
    if (!energy) {
      facts.push(`${this._number(watts.get(cell.key))} W`);
      if (cell.label) facts.push(words('best', { value: this._number(best.get(cell.surface.id)) }));
    }
    if (kwh.get(cell.key) !== null) facts.push(words('today', { value: this._number(kwh.get(cell.key), 2) }));
    const live = [];
    // Performance holds its last value at night; only show it with the light
    // it was measured in.
    if (!past && !energy && best.get(cell.surface.id) >= WEAK_FROM) {
      for (const key of ['performance', 'shading']) {
        const value = numberOf(hass.states[cell[key]]);
        if (value !== null) live.push(`${words(key)} ${this._number(value)} %`);
      }
    }
    const faults = hass.states[cell.surface.weak_panel]?.attributes?.panels ?? [];
    const name = cell.label ? words('panel', { label: cell.label }) : words('whole');
    const lines = [
      html('div', { className: 'row' },
        html('strong', { textContent: `${cell.surface.name}, ${name}` }),
        html('button', { type: 'button', className: 'link', textContent: words('more'), onclick: () => this._more(cell.power) })),
      html('div', { textContent: facts.join(' · ') }),
      live.length ? html('div', { className: 'muted', textContent: live.join(' · ') }) : null,
      cell.label && faults.includes(cell.label) ? html('div', { textContent: `⚠ ${words('fault')}` }) : null,
    ];
    parts.details.replaceChildren(...lines.filter(Boolean));
  }
}

// Guarded: the module can be loaded twice, after an update even in two
// versions, and defining a custom element twice throws.
if (globalThis.customElements && !globalThis.customElements.get(CARD_TAG)) {
  globalThis.customElements.define(CARD_TAG, BrightSideCard);
  globalThis.customCards = globalThis.customCards || [];
  globalThis.customCards.push({
    type: CARD_TAG,
    name: 'Bright Side',
    description: 'The house from above with every solar panel in its place.',
    documentationURL: 'https://github.com/chriguschneider/hass-bright-side#card',
  });
  console.info(`%c${CARD_TAG} ${CARD_VERSION}`, 'font-weight: bold');
}
