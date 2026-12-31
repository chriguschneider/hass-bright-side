// Bright Side card: the house from above with every panel in its place.
// Shipped inside the integration and loaded on every dashboard by
// __init__.py, so there is nothing to add under Settings -> Dashboards ->
// Resources.
//
// Plain ES modules, no build step: what is committed is what the browser
// runs. Pure helpers live in modules of their own so vitest can test them in
// Node, where HTMLElement and customElements do not exist.

import { EDITOR_TAG } from './bright-side-card-editor.js';
import { validateConfig } from './config.js';
import {
  atSunrise, barsOf, drawnAzimuth, energyOf, filled, lastStep, loadPlant, numberOf, sharedDay, STEP_MINUTES, sunAt, sunDay,
} from './day.js';
import { edgePoint, pointAt, timeNear, timePlace, trackOf, turnBetween } from './edge.js';
import { layoutOf } from './layout.js';
import { html, Picture, PICTURE_STYLE, svg, text } from './picture.js';
import { openDialog } from './popup.js';
import { textFor } from './text.js';
import { bestOf, blockedAt, cellsOf, headline, shadeOf, sumOf } from './values.js';

export const CARD_VERSION = '0.1.0-beta.1';
export const CARD_TAG = 'bright-side-card';

const MINUTE = 60_000;
const STEP = STEP_MINUTES * MINUTE;
// Direct sun on a facade from which it counts as in the sun, W/m².
const SUNSHINE = 10;

// The rim of the tile, in pixels from its edge: the line of the day, the
// letters of the compass, and where the content begins. Each has its own ring,
// so nothing in one can cover anything in another.
const LINE = 13;
const LETTERS = 28;
const RIM = 38;
// The time beside the sun while it is dragged: how far from it.
const BUBBLE = 54;

// What an arrow key moves the sun by, in minutes.
const KEY_STEP = 15;
const PAGE_STEP = 60;

const STYLE = `
  :host { display: block; }
  ha-card { position: relative; overflow: hidden; color: var(--primary-text-color); -webkit-tap-highlight-color: transparent;
    --bs-rest: color-mix(in srgb, var(--primary-text-color) 15%, transparent);
    --bs-hover: color-mix(in srgb, var(--primary-text-color) 20%, transparent);
    --bs-press: color-mix(in srgb, var(--primary-text-color) 30%, transparent); }
  ha-card.home-assistant { --bs-sun: var(--energy-solar-color, #ff9800); --bs-block: transparent; --bs-line: var(--divider-color);
    --bs-panel: color-mix(in srgb, var(--primary-text-color) 8%, transparent); }
  ha-card.bubble { --bs-sun: #ffb300; --bs-block: color-mix(in srgb, var(--primary-text-color) 7%, transparent); --bs-line: none;
    --bs-panel: color-mix(in srgb, var(--primary-text-color) 11%, transparent);
    border: 0; border-radius: 32px; }
  .content { padding: ${RIM}px; }
  .head { container-type: inline-size; }
  .message { padding: 16px; color: var(--secondary-text-color); }
  .title { padding: 0 4px 6px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .head { display: block; width: calc(100% + 8px); margin: -4px -4px 14px; padding: 4px; border: 0; background: none; cursor: pointer;
    font: inherit; color: inherit; text-align: start; border-radius: 12px; transition: background 0.15s; }
  .head:active { background: var(--bs-hover); }
  @media (hover: hover) { .head:hover:not(:active) { background: color-mix(in srgb, var(--primary-text-color) 7%, transparent); } }
  .head:focus-visible { outline: 2px solid var(--primary-text-color); }
  .line { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 12px;
    font-variant-numeric: tabular-nums; }
  .energy { font-size: clamp(22px, 12.5cqi, 32px); line-height: 1.2; font-weight: 700; }
  .power { font-size: clamp(14px, 6.6cqi, 17px); font-weight: 600; }
  .progress { display: block; height: 8px; border-radius: 4px; margin: 8px 0; background: var(--bs-rest); overflow: hidden; }
  .progress span { display: block; height: 100%; min-width: 8px; border-radius: 4px; background: var(--bs-sun); }
  .small { font-size: 13px; line-height: 1.4; color: var(--secondary-text-color); }
  .small b { font-weight: 600; color: var(--primary-text-color); }
  .small span:last-child { margin-inline-start: auto; }
  .rim { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .rim path { fill: none; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
  .rim .ahead { stroke: var(--secondary-text-color); stroke-opacity: 0.4; }
  .rim .gone { stroke: var(--bs-sun); }
  .rim text { fill: var(--secondary-text-color); font-size: 11px; font-weight: 600; fill-opacity: 0.7;
    text-anchor: middle; dominant-baseline: central; }
  .rim .time { font-size: 10.5px; font-weight: 400; fill-opacity: 1; font-variant-numeric: tabular-nums; }
  .sun { position: absolute; left: -22px; top: -22px; width: 44px; height: 44px; display: grid; place-items: center;
    cursor: grab; touch-action: none; outline: none; }
  .sun.fixed { pointer-events: none; }
  .sun:active { cursor: grabbing; }
  .sun i { box-sizing: border-box; width: 20px; height: 20px; border: 4px solid var(--bs-sun); border-radius: 50%;
    background: var(--ha-card-background, var(--card-background-color, #fff)); transition: scale 0.15s; }
  .sun:active i { scale: 1.25; }
  .sun:focus-visible i, .sun:focus-visible svg { outline: 2px solid var(--primary-text-color); outline-offset: 3px; border-radius: 50%; }
  .sun svg { display: none; width: 22px; height: 22px; fill: var(--secondary-text-color); }
  .sun.moon i { display: none; }
  .sun.moon svg { display: block; }
  .bubble-time { position: absolute; left: 0; top: 0; translate: -50% -50%; padding: 0 12px; border-radius: 15px; background: var(--bs-sun);
    color: #2b1a00; font-size: 14px; line-height: 30px; font-weight: 700; font-variant-numeric: tabular-nums; pointer-events: none;
    white-space: nowrap; }
  [hidden] { display: none !important; }
  ${PICTURE_STYLE}
`;

const MOON = 'M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.39 5.39 0 0 1-4.4 2.26 5.4 5.4 0 0 1-3.14-9.8C12.92 3.04 12.46 3 12 3Z';

const Base = globalThis.HTMLElement ?? class {};

export class BrightSideCard extends Base {
  // The time the sun was dragged to, null for now.
  _at = null;
  _dialog = null;

  static getStubConfig() {
    return {};
  }

  static getConfigElement() {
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
    const language = before.locale !== hass.locale || before.language !== hass.language;
    if (language) this._drawn = null;
    const changed =
      language ||
      this._watched?.some((id) => before.states[id] !== hass.states[id]);
    if (changed) this._render();
  }

  connectedCallback() {
    this._timer = setInterval(() => this._refresh(), STEP);
    if (this._hass) this._refresh();
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    cancelAnimationFrame(this._frame);
    this._at = null;
    this._dialog?.closeDialog();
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
      if (JSON.stringify(plant) !== JSON.stringify(this._plant)) this._take(plant);
    } catch (error) {
      if (!this._plant) {
        this._error = ['not_found', 'unknown_command'].includes(error?.code) ? 'missing' : String(error?.message ?? error);
        this._drawn = null;
      }
    }
    this._render();
    if (this._plant) {
      await this._loadShading();
      try {
        this._day = await sharedDay(hass, {
          power: this._cells.map((c) => c.power).filter(Boolean),
          irradiance: this._plant.facades.map((f) => f.irradiance).filter(Boolean),
          forecast: [this._forecast.today, this._forecast.remaining_today].filter(Boolean),
        });
      } catch (error) {
        // Without the recorder the card still shows what is measured now.
        console.warn(`${CARD_TAG}: no values of today`, error);
      }
      this._render();
    }
    this._loading = false;
  }

  _take(plant) {
    this._plant = plant;
    this._error = null;
    this._cells = cellsOf(plant);
    this._forecast = plant.forecast ?? {};
    this._watched = [
      ...this._cells.map((c) => c.power),
      ...plant.surfaces.map((s) => s.weak_panel),
      ...plant.facades.map((f) => f.irradiance),
      ...Object.values(this._forecast),
    ].filter(Boolean);
    this._drawn = null;
  }

  async _loadShading() {
    try {
      this._shading = await this._hass.callWS({ type: 'bright_side/shading' });
    } catch {
      // Then every shade counts as unknown, and nothing can be corrected.
      this._shading = null;
    }
  }

  // --- Writing numbers ---------------------------------------------------

  get _language() {
    return this._hass.locale?.language ?? this._hass.language;
  }

  _number(value, digits = 0) {
    if (value === null || value === undefined) return '–';
    return new Intl.NumberFormat(this._language, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  }

  _clock(time, short = false) {
    const format = this._hass.locale?.time_format;
    const options = {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: this._hass.config?.time_zone,
      ...(format === '12' ? { hour12: true } : format === '24' ? { hourCycle: 'h23' } : {}),
    };
    let writer = new Intl.DateTimeFormat(this._language, options);
    if (writer.resolvedOptions().hour12) writer = new Intl.DateTimeFormat(this._language, { ...options, hour: 'numeric' });
    const parts = writer.formatToParts(time);
    // On the rim there is no room for "AM", and nobody takes sunrise for the evening.
    return parts.filter((p) => !short || p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
  }

  // --- Building ----------------------------------------------------------

  _build() {
    const words = (this._words = textFor(this._language));
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    const look = this._config.look ?? 'home-assistant';
    const card = html('ha-card', { className: look });
    root.replaceChildren(html('style', { textContent: STYLE }), card);
    this._size?.disconnect();

    const message = this._error
      ? this._error === 'missing' ? words('missing') : this._error
      : !this._plant ? words('loading')
      : !this._plant.surfaces.length ? words('noSurface')
      : null;
    if (message) {
      card.append(html('div', { textContent: message, className: 'message' }));
      return false;
    }

    const { latitude } = this._hass.config ?? {};
    const layout = layoutOf(this._plant, this._config, { latitude });
    const picture = new Picture(layout, words, {
      numbers: this._config.numbers !== false, radius: look === 'bubble' ? 8 : 4,
    });
    const open = (event) => {
      const target = event.target.closest?.('[data-cell], [data-facade]');
      if (!target) return false;
      const { cell, facade } = target.dataset;
      this._open(cell ? { cell } : { facade }, target);
      return true;
    };
    picture.root.addEventListener('click', open);
    picture.root.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && open(event)) event.preventDefault();
    });

    const parts = {
      card,
      picture,
      energy: html('span', { className: 'energy' }),
      power: html('span', { className: 'power' }),
      fill: html('span'),
      left: html('span'),
      right: html('span'),
      rim: svg('svg', { class: 'rim', 'aria-hidden': 'true' }),
      time: html('div', { className: 'bubble-time', hidden: true, attributes: { 'aria-hidden': 'true' } }),
    };
    parts.bar = html('span', { className: 'progress' }, parts.fill);
    parts.head = html('button', { type: 'button', className: 'head', attributes: { 'aria-haspopup': 'dialog' } },
      html('span', { className: 'line' }, parts.energy, parts.power),
      parts.bar,
      html('span', { className: 'line small' }, parts.left, parts.right));
    parts.head.addEventListener('click', () => this._open({ today: true }, parts.head));
    parts.sun = this._buildSun(words);
    card.append(
      parts.rim,
      html('div', { className: 'content' },
        this._config.title ? html('div', { className: 'title', textContent: this._config.title }) : null,
        parts.head, picture.root),
      parts.sun,
      parts.time,
    );
    if (globalThis.ResizeObserver) {
      this._size = new ResizeObserver(() => {
        picture.fit(picture.root.clientWidth || picture.root.getBoundingClientRect().width);
        this._renderRim();
      });
      this._size.observe(card);
      this._size.observe(picture.root);
    }
    this._parts = parts;
    return true;
  }

  // --- The sun as a slider -----------------------------------------------

  _buildSun(words) {
    const sun = html('div', { className: 'sun', hidden: true, attributes: { role: 'slider', 'aria-label': words('drag') } },
      html('i'), svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: MOON })));
    const drag = (event) => {
      const track = this._track.filter((p) => p.time >= this._range.from && p.time <= this._range.to);
      const time = timeNear(track, this._onCard({ x: event.clientX, y: event.clientY }), this._at ?? this._range.to);
      if (time !== null) this._show(time);
    };
    let held = null;
    sun.addEventListener('pointerdown', (event) => {
      if (event.button || held !== null || !this._range) return;
      held = event.pointerId;
      sun.setPointerCapture(held);
      cancelAnimationFrame(this._frame);
      this._held = true;
      // The app opens its menu when a finger comes in from the left edge.
      event.stopPropagation();
      if (!this._parts.sun.classList.contains('moon')) this._show(this._at ?? this._range.to);
    });
    sun.addEventListener('pointermove', (event) => {
      if (event.pointerId !== held) return;
      event.stopPropagation();
      drag(event);
    });
    const letGo = (event) => {
      if (event.pointerId !== held) return;
      held = null;
      this._release();
    };
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) sun.addEventListener(name, letGo);
    for (const name of ['touchstart', 'touchmove']) {
      sun.addEventListener(name, (event) => event.stopPropagation(), { passive: true });
    }
    sun.addEventListener('blur', () => {
      if (held === null) this._release();
    });
    sun.addEventListener('keydown', (event) => this._key(event));
    return sun;
  }

  /** Arrow keys follow the picture: towards sunset is later. */
  _key(event) {
    if (!this._range) return;
    if (event.key === 'Escape' && this._at !== null) {
      event.stopPropagation();
      return void this._release();
    }
    const { from, to } = this._range;
    const later = this._track.at(-1).x < this._track[0].x ? 'ArrowLeft' : 'ArrowRight';
    const minutes = {
      ArrowLeft: later === 'ArrowLeft' ? KEY_STEP : -KEY_STEP,
      ArrowRight: later === 'ArrowRight' ? KEY_STEP : -KEY_STEP,
      ArrowDown: KEY_STEP,
      ArrowUp: -KEY_STEP,
      PageDown: PAGE_STEP,
      PageUp: -PAGE_STEP,
      Home: -Infinity,
      End: Infinity,
    }[event.key];
    if (!minutes) return;
    event.preventDefault();
    event.stopPropagation();
    cancelAnimationFrame(this._frame);
    const time = (this._at ?? to) + minutes * MINUTE;
    // Past the present there is nothing to look at.
    if (time >= to && this._sun.up) return void this._release();
    this._held = true;
    this._show(Math.max(from, Math.min(time, to)));
  }

  _show(time) {
    this._at = time;
    this._render();
  }

  /** Let the sun glide back to where it is. */
  _release() {
    cancelAnimationFrame(this._frame);
    this._held = false;
    const from = this._at;
    const to = this._range?.to;
    const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (from === null || to === undefined || still) return void this._show(null);
    const begin = performance.now();
    const length = Math.min(1400, 300 + ((to - from) / MINUTE) * 2);
    const glide = (now) => {
      const x = Math.min(1, Math.max(0, (now - begin) / length));
      this._show(x < 1 ? from + (to - from) * (1 - (1 - x) ** 3) : null);
      if (x < 1) this._frame = requestAnimationFrame(glide);
    };
    this._frame = requestAnimationFrame(glide);
  }

  // --- Values ------------------------------------------------------------

  /** The day of the sun; worked out anew every few minutes. */
  _sunDay(now) {
    const { latitude, longitude } = this._hass.config ?? {};
    if (!this._day || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    const key = [this._day.start, Math.floor(now / MINUTE), latitude, longitude].join();
    if (this._sunKey !== key) {
      this._sunKey = key;
      this._sunNow = sunDay(now, this._day.start, this._day.end, latitude, longitude);
    }
    return this._sunNow;
  }

  _state(id) {
    return id ? numberOf(this._hass.states[id]) : null;
  }

  /**
   * Everything the tile shows, now (`at` null) or at a time of today:
   * { time, up, over, watts, kwh, delivered, remaining, tomorrow, direct }.
   */
  _values(at = null) {
    const { _cells: cells, _day: day, _plant: plant, _forecast: forecast, _sun: sun } = this;
    const time = at ?? Date.now();
    const step = at === null ? null : Math.max(0, Math.min(Math.floor((at - day.start) / STEP), day.steps - 1));
    // A short gap says nothing about the panels; the slider passes over it.
    const read = (id) => (step === null ? this._state(id) : filled(day.series[id] ?? [])[step] ?? null);
    const watts = new Map(cells.map((c) => [c.key, read(c.power)]));
    const kwh = new Map(cells.map((c) => [c.key, energyOf(day, c.power, step === null ? undefined : step + 1)]));
    const up = at !== null || !sun || sun.up;
    const noon = day ? (day.start + day.end) / 2 : 0;
    // After sunset the day is over; before sunrise it has not begun.
    const over = !up && time > (sun.set ?? noon);
    let delivered = sumOf(kwh.values());
    if (delivered === null && day && !up && !over) delivered = 0;
    return {
      time,
      up,
      over,
      watts,
      kwh,
      delivered,
      remaining: forecast.remaining_today ? read(forecast.remaining_today) : null,
      tomorrow: this._state(forecast.tomorrow),
      direct: new Map(plant.facades.map((f) => [f.id, read(f.irradiance)])),
    };
  }

  _blocked(time) {
    const { latitude, longitude } = this._hass.config ?? {};
    return blockedAt(this._shading, Number.isFinite(latitude) ? sunAt(time, latitude, longitude) : null);
  }

  _name(cell) {
    return `${cell.surface.name}, ${cell.label ? this._words('panel', { label: cell.label }) : this._words('whole')}`;
  }

  // --- Drawing -----------------------------------------------------------

  _render() {
    if (!this._config || !this._hass) return;
    if (!this._drawn) this._drawn = this._build() ? 'plant' : 'message';
    if (this._drawn !== 'plant') return;
    // A tablet on the wall is never reloaded; without a connection at
    // midnight it would show yesterday as today.
    const now = Date.now();
    if (this._day && now >= this._day.end) {
      this._day = null;
      this._at = null;
    }
    this._sun = this._sunDay(now);
    this._setRange(now);
    const values = this._values(this._at);
    this._renderHead(values);
    this._renderHouse(values);
    this._renderRim();
    this._dialog?.update(this._model(this._opened));
  }

  /** The times the sun can be dragged to: the day so far, with values. */
  _setRange(now) {
    const { _sun: sun, _day: day } = this;
    this._range = null;
    if (sun?.from !== null && sun?.from !== undefined) {
      const last = day.start + lastStep(day, this._cells.map((c) => c.power)) * STEP;
      const from = Math.max(sun.from, day.start);
      const to = Math.min(now, sun.to);
      if (last >= from && to > from) this._range = { from, to };
    }
    if (!this._range) this._at = null;
    else if (this._at) this._at = Math.min(Math.max(this._at, this._range.from), this._range.to);
  }

  _renderHead(values) {
    const { _parts: parts, _words: words } = this;
    const { share, left, right } = headline(values);
    parts.energy.textContent = `${this._number(values.delivered, 1)} kWh`;
    parts.power.textContent = values.up ? `${this._number(sumOf(values.watts.values()))} W` : '';
    // A time without a recorded forecast keeps the place of the bar free:
    // a tile that changes its height moves the sun away under the finger.
    parts.bar.hidden = share === null && !this._forecast.remaining_today;
    parts.bar.style.visibility = share === null ? 'hidden' : '';
    parts.fill.style.width = `${(share ?? 0) * 100}%`;
    parts.fill.hidden = !share;
    parts.left.textContent = words(left.key);
    parts.right.replaceChildren(...this._emphasized(right));
  }

  /** A text whose number stands out. */
  _emphasized(part) {
    if (!part) return [];
    const [before, after] = this._words(part.key, { value: '\0' }).split('\0');
    const [unit, ...rest] = after.trimStart().split(' ');
    return [before, html('b', { textContent: `${this._number(part.value, 1)} ${unit}` }), rest.length ? ` ${rest.join(' ')}` : ''];
  }

  _renderHouse(values) {
    const { _parts: parts, _words: words, _cells: cells } = this;
    // At night the panels show their day instead of a field of zeros.
    const { up, over, watts, kwh, direct, time } = values;
    const shown = over ? kwh : watts;
    // By yield per rated watt: a whole surface is no better for being big.
    const most = over ? Math.max(...cells.map((c) => (kwh.get(c.key) ?? 0) / c.rated), 1e-9) : 1;
    const states = over ? new Map() : shadeOf(cells, watts, this._blocked(time));
    parts.picture.setCells(new Map(cells.map((c) => {
      const value = shown.get(c.key) ?? null;
      const amount = value === null ? words('unknown') : `${this._number(value, over ? 1 : 0)} ${over ? 'kWh' : 'W'}`;
      const state = states.get(c.key);
      const said = { known: 'knownShade', weak: 'weakShade' }[state];
      return [c.key, {
        // Before sunrise there is nothing to tell, and zeros are no news.
        text: up || over ? this._number(value, over ? 1 : 0) : '',
        share: (value ?? 0) / c.rated / most,
        state,
        label: [`${this._name(c)}: ${amount}`, said && words(said)].filter(Boolean).join(', '),
      }];
    })));
    for (const facade of this._plant.facades) {
      const lit = !over && (direct.get(facade.id) ?? 0) >= SUNSHINE;
      parts.picture.setBar(facade.id, lit, `${facade.name}: ${words(lit ? 'inSun' : 'notInSun')}`);
    }
  }

  /**
   * A point of the window in pixels of the card, inside of its border. A
   * dialog that grows while it opens draws the card smaller than it is.
   */
  _onCard({ x, y }) {
    const { card } = this._parts;
    const { left, top, width } = card.getBoundingClientRect();
    const scale = width / card.offsetWidth || 1;
    return { x: (x - left) / scale - card.clientLeft, y: (y - top) / scale - card.clientTop };
  }

  /** Line, compass, times and sun on the edge of the tile. */
  _renderRim() {
    const { _parts: parts, _words: words, _sun: sun, _hass: hass } = this;
    const { offsetWidth: w, offsetHeight: h } = parts.card;
    const matrix = parts.picture.root.getScreenCTM?.();
    if (!w || !h || !matrix) return;
    const { house, turn } = parts.picture.layout;
    const middle = this._onCard(new DOMPoint(house.x + house.w / 2, house.y + house.h / 2).matrixTransform(matrix));
    // The rim is drawn inside of the border of the card.
    const border = parts.card.clientLeft;
    const frame = {
      w: w - 2 * border, h: h - 2 * border, cx: middle.x, cy: middle.y,
      radius: Number.parseFloat(getComputedStyle(parts.card).borderTopLeftRadius) || 0,
    };
    const taken = [];
    const drawing = ['north', 'east', 'south', 'west'].map((name, i) => {
      const at = edgePoint(frame, LETTERS, i * 90 - turn);
      taken.push({ ...at, w: 10, h: 10 });
      return text(words(name), at);
    });

    const now = this._at ?? Date.now();
    const { latitude, longitude } = hass.config ?? {};
    this._track = sun?.path.length
      ? trackOf(frame, LINE, sun.path.map((p) => ({ time: p.time, angle: p.azimuth - turn })))
      : [];
    const day = this._at !== null;
    const up = day || sun?.up;
    parts.sun.hidden = !sun;
    if (sun) {
      const spot = up && this._track.length
        ? pointAt(this._track, now)
        : edgePoint(frame, LINE, drawnAzimuth(now, latitude, longitude) - turn);
      if (!up) taken.push({ ...spot, w: 18, h: 18 });
      this._renderSun(frame, spot, up);
    }
    if (this._track.length) {
      const passed = this._track.filter((p) => p.time <= now);
      const gone = up ? [...passed, pointAt(this._track, now)] : passed;
      const line = (points) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');
      drawing.unshift(svg('path', { class: 'ahead', d: line(this._track) }));
      if (gone.length > 1) drawing.splice(1, 0, svg('path', { class: 'gone', d: line(gone) }));
      drawing.push(...this._times(frame, taken));
    }
    parts.rim.replaceChildren(...drawing);
  }

  /** The times of sunrise and sunset at the ends of the line. */
  _times(frame, taken) {
    const { rise, set, path } = this._sun;
    const sense = Math.sign(path.slice(1).reduce((sum, p, i) => sum + turnBetween(path[i].azimuth, p.azimuth), 0)) || 1;
    const { turn } = this._parts.picture.layout;
    return [[rise, path[0], -sense], [set, path.at(-1), sense]].flatMap(([time, end, away]) => {
      if (time === null) return [];
      const content = this._clock(time, true);
      const place = timePlace(frame, {
        inset: LINE, inner: LETTERS, angle: end.azimuth - turn, away, w: content.length * 5.6, h: 11, taken, track: this._track,
      });
      if (!place) return [];
      taken.push(place);
      return [text(content, { class: 'time', x: place.x.toFixed(1), y: place.y.toFixed(1) })];
    });
  }

  _renderSun(frame, spot, up) {
    const { _parts: parts, _words: words, _range: range } = this;
    const time = this._at ?? Date.now();
    const { sun } = parts;
    sun.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px)`;
    sun.classList.toggle('moon', !up);
    sun.classList.toggle('fixed', !range);
    sun.setAttribute('tabindex', range ? 0 : -1);
    const minutes = (t) => Math.round((t - this._day.start) / MINUTE);
    sun.setAttribute('aria-disabled', String(!range));
    sun.setAttribute('aria-valuemin', minutes(range?.from ?? time));
    sun.setAttribute('aria-valuemax', minutes(range?.to ?? time));
    sun.setAttribute('aria-valuenow', minutes(Math.min(time, range?.to ?? time)));
    sun.setAttribute('aria-valuetext',
      this._at ? this._clock(time) : `${words('now')}, ${this._clock(time)}${up ? '' : `, ${words('sunDown')}`}`);

    const bubble = parts.time;
    bubble.hidden = !this._held || !this._at;
    if (bubble.hidden) return;
    bubble.textContent = this._clock(Math.round(time / STEP) * STEP);
    const dx = frame.cx - spot.x;
    const dy = frame.cy - spot.y;
    const far = Math.hypot(dx, dy) || 1;
    const inside = (value, size, whole) => Math.min(whole - size / 2 - 6, Math.max(size / 2 + 6, value));
    const x = inside(spot.x + (dx / far) * BUBBLE, bubble.offsetWidth, frame.w);
    const y = inside(spot.y + (dy / far) * BUBBLE, bubble.offsetHeight, frame.h);
    bubble.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  // --- Pop-ups -----------------------------------------------------------

  /** `what` is { today }, { cell: key } or { facade: id }. */
  _open(what, opener) {
    this._opened = what;
    this._note = null;
    openDialog(this, {
      look: this._config.look ?? 'home-assistant',
      words: this._words,
      model: this._model(what),
      opener,
      opened: (dialog) => (this._dialog = dialog),
      closed: () => (this._dialog = null),
    });
  }

  /** What a pop-up shows: always the present, and the course of the day. */
  _model(what) {
    const values = this._values();
    if (what.today) return this._todayModel(values);
    if (what.facade) return this._facadeModel(this._plant.facades.find((f) => f.id === what.facade), values);
    return this._cellModel(this._cells.find((c) => c.key === what.cell), values);
  }

  _todayModel({ delivered, remaining, tomorrow, over }) {
    const { _words: words, _forecast: forecast, _hass: hass } = this;
    const kwh = (value) => `${this._number(value, 1)} kWh`;
    const morning = forecast.today ? atSunrise(this._day, forecast.today, this._sun?.rise) : null;
    return {
      title: words('today'),
      chart: this._chart(this._cells.map((c) => c.power), 'W', hass.states[forecast.today]?.attributes?.watts),
      rows: [
        [words('rowDelivered'), kwh(delivered)],
        ...(over || remaining === null ? [] : [[words('rowToCome'), words('about', { value: kwh(remaining) })]]),
        ...(morning === null ? [] : [[words('rowMorning'), kwh(morning)]]),
        ...(tomorrow === null ? [] : [[words('rowTomorrow'), words('about', { value: kwh(tomorrow) })]]),
      ],
      buttons: [],
    };
  }

  _facadeModel(facade, { direct }) {
    const words = this._words;
    return {
      title: facade.name,
      chart: this._chart([facade.irradiance], 'W/m²'),
      rows: [[words('rowSun'), `${this._number(direct.get(facade.id))} W/m²`]],
      buttons: this._history(facade.irradiance),
    };
  }

  _cellModel(cell, { over, watts, kwh, time }) {
    const words = this._words;
    const amount = over ? (v) => `${this._number(v, 2)} kWh` : (v) => `${this._number(v)} W`;
    const best = bestOf(this._cells, over ? kwh : watts).get(cell.surface.id);
    const faults = this._hass.states[cell.surface.weak_panel]?.attributes?.panels ?? [];
    const rows = [[words('today'), `${this._number(kwh.get(cell.key), 2)} kWh`]];
    if (!over) rows.unshift([words('now'), amount(watts.get(cell.key))]);
    if (cell.surface.panels.length > 1) {
      rows.push([words('rowBest'), `${amount(best.value)} (${best.cell.label})`]);
    }
    const notes = [];
    if (!over) {
      const blocked = this._blocked(time).get(cell.key) ?? 0;
      const state = shadeOf(this._cells, watts, new Map([[cell.key, blocked]])).get(cell.key);
      const shade = Math.round(blocked * 100);
      const some = shade >= 10;
      const key = state === 'weak' ? (some ? 'shadeMore' : 'shadeNew') : some ? 'shadeKnown' : 'shadeNone';
      rows.push([words('rowShade'), words(key, { value: shade })]);
      if (state === 'weak') notes.push(words('weakNote'));
    }
    if (cell.label && faults.includes(cell.label)) notes.push(words('fault'));
    return {
      title: cell.label ? `${cell.surface.name} ${cell.label}` : cell.surface.name,
      chart: this._chart([cell.power], 'W'),
      rows,
      note: this._note ?? notes.join(' '),
      buttons: [...this._corrections(cell, over), ...this._history(cell.power)],
    };
  }

  /** Correcting what was learned is for administrators, as the command is. */
  _corrections(cell, over) {
    const words = this._words;
    if (!this._hass.user?.is_admin || !this._shading) return [];
    const send = (action, done) => async () => {
      try {
        await this._hass.callWS({
          type: `bright_side/shading/${action}`, entry_id: this._plant.entry_id, surface: cell.surface.id, panel: cell.label,
        });
        this._note = words(done);
        await this._loadShading();
      } catch (error) {
        this._note = error?.code === 'no_value' ? words('noValue') : String(error?.message ?? error);
      }
      this._render();
    };
    return [
      ...(over ? [] : [{ name: 'accept', text: words('accept'), run: send('accept', 'accepted') }]),
      { name: 'forget', text: words('forget'), sure: words('forgetSure'), run: send('forget', 'forgotten') },
    ];
  }

  _history(entityId) {
    if (!entityId) return [];
    return [{ name: 'more', text: this._words('more'), run: () => {
      // Ours first: it lies above everything Home Assistant can open.
      this._dialog?.closeDialog();
      this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId } }));
    } }];
  }

  _chart(ids, unit, forecast) {
    const { _day: day, _sun: sun, _words: words } = this;
    if (!day) return null;
    const from = Math.max(sun?.from ?? day.start, day.start);
    const to = Math.min(sun?.to ?? day.end, day.end);
    const bars = barsOf(day, ids.filter(Boolean), from, to, forecast);
    const said = (bar) => `${this._number(bar.value)} ${unit}`;
    const best = bars.reduce((a, b) => ((b.value ?? -1) > (a?.value ?? -1) && !b.ahead ? b : a), null);
    return {
      bars,
      ends: [this._clock(from), this._clock(to)],
      tip: (bar) => `${this._clock(bar.time)}: ${said(bar)}`,
      label: best && best.value !== null ? words('chart', { value: said(best), time: this._clock(best.time) }) : words('noChart'),
    };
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
