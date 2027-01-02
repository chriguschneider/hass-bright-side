// Bright Side card: the house from above with every panel in its place.
// Shipped inside the integration and loaded on every dashboard by
// __init__.py, so there is nothing to add under Settings -> Dashboards ->
// Resources.
//
// Plain ES modules, no build step: what is committed is what the browser
// runs. Pure helpers live in modules of their own so vitest can test them in
// Node, where HTMLElement and customElements do not exist.

import { EDITOR_TAG } from './bright-side-card-editor.js';
import { follow, PLANT_CHANGED, reasonOf } from './changes.js';
import { placeOf, slotOf, ticksOf, topOf } from './chart.js';
import { COLORS, DARK_COLORS, isDark } from './colors.js';
import { arrangedConfig, validateConfig } from './config.js';
import {
  ask, atSunrise, barsOf, curveOf, dimmed, drawnAzimuth, energyOf, filled, incidence, isUp, lastStep, numberOf, sharedDay,
  shortOf, staleDays, STEP_MINUTES, sunAt, sunDay, within,
} from './day.js';
import { besideSun, boxesOf, edgePoint, endRuns, endsOf, hits, pointAt, timeNear, trackOf } from './edge.js';
import { clockIn, languageOf, numberIn } from './format.js';
import { freshen, freshenNow, watchHands } from './fresh.js';
import { layoutOf } from './layout.js';
import { button, failure, gently, isPlain, LOOK, shapes } from './look.js';
import { barsAhead, energyBetween, expectedAt, outlookOf, surfacesAt } from './outlook.js';
import { html, Picture, PICTURE_STYLE, surfaceOf, svg, text } from './picture.js';
import { openDialog } from './popup.js';
import { layoutOfSurfaces, SurfacePicture, SURFACES_STYLE } from './surfaces.js';
import { textFor } from './text.js';
import { bestOf, blockedAt, canAccept, cellsOf, glow, headline, shadeOf, sumOf } from './values.js';

export const CARD_VERSION = '0.1.0-beta.4';
export const CARD_TAG = 'bright-side-card';

const MINUTE = 60_000;
const STEP = STEP_MINUTES * MINUTE;
// After this long without values of today it is said that they are missing.
export const PATIENT = 15_000;
// This long after sunrise the panels should have delivered something: inverters
// wake up later than the sun.
const WAKE = 60 * MINUTE;
// In how many seconds what was not there is asked for again; the last one stays.
const AGAIN = [5, 10, 20, 30, 60];
// From this strength a facade is said to be in the sun.
const LIT = 0.05;
// The scale of the picture on the page, which has more room for it.
const ON_PAGE = 1.8;

// The rim of the tile, in pixels from its edge: the line of the day with the
// times at its ends, the letters of the compass, and where the content begins.
const LINE = 13;
const LETTERS = 28;
const RIM = 40;
// The ring or the moon around its middle.
const RING = 10;
// Height of the times and letters on the edge, and the width of a digit and of
// anything else in them.
const AXIS = 12;
const DIGIT = 6.7;
const COLON = 3.5;

// What an arrow key moves the sun by, in minutes.
const KEY_STEP = 15;
const PAGE_STEP = 60;

const STYLE = `
  :host { display: block; }
  ha-card { position: relative; overflow: hidden; color: var(--primary-text-color); -webkit-tap-highlight-color: transparent;
    font-size: 15px; line-height: 1.4; --bs-line: none;${COLORS} }
  /* On a page of its own nobody may have loaded the card of Home Assistant. */
  ha-card:not(:defined) { display: block; background: var(--ha-card-background, var(--card-background-color, #fff));
    border: 1px solid var(--divider-color); border-radius: var(--ha-card-border-radius, 12px); }
  ha-card.dark {${DARK_COLORS} }
  ha-card.home-assistant { --bs-block: color-mix(in srgb, var(--bs-panel) 8%, transparent);
    --bs-line: color-mix(in srgb, var(--bs-panel) 45%, transparent); }
  /* The page gives it the corners and the edge of the boxes beside it. */
  ha-card.bubble { border: var(--bs-edge, 0); border-radius: var(--bs-corner, 32px); }
  .content { padding: ${RIM}px; }
  .head { container-type: inline-size; }
  .message { padding: 16px; }
  .message p { margin: 0; }
  /* Above the sun and its line: they can be used again after it. */
  .stale { position: relative; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 12px 16px;
    background: color-mix(in srgb, var(--bs-notice) 20%, var(--ha-card-background, var(--card-background-color, #fff))); }
  .stale span { flex: 1 1 180px; font-size: 13px; line-height: 1.4; }
  .stale .button span { flex: none; font-size: 15px; }
  .title { padding: 0 0 8px; font-size: 18px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  .head { display: block; width: calc(100% + 8px); margin: -4px -4px 14px; padding: 4px; border: 0; background: none; cursor: pointer;
    font: inherit; color: inherit; text-align: start; border-radius: 8px; transition: background 0.15s; }
  .head:active { background: var(--bs-soft-strong); }
  @media (hover: hover) { .head:hover:not(:active) { background: var(--bs-soft); } }
  .head:focus-visible { outline-offset: 0; }
  .line { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; white-space: nowrap;
    font-variant-numeric: tabular-nums; }
  .line.big { height: calc(1.2 * clamp(22px, 12.5cqi, 32px)); }
  .energy { font-size: clamp(22px, 12.5cqi, 32px); line-height: 1.2; font-weight: 600; }
  .energy small { font-size: 0.5em; font-weight: 400; color: var(--secondary-text-color); }
  .power { font-size: clamp(14px, 6.6cqi, 17px); font-weight: 600; }
  .head.guess .energy { font-size: clamp(20px, 11.2cqi, 32px); }
  .head.guess .power { color: var(--secondary-text-color); }
  /* Filled is delivered, pale is expected. A notch is the time the sun was dragged to. */
  .progress { display: block; position: relative; height: 8px; border-radius: 4px; margin: 8px 0; overflow: hidden; }
  .progress::before { content: ''; position: absolute; inset: 0; background: var(--bs-sun); opacity: 0.38; }
  .progress span { position: absolute; inset: 0 auto 0 0; min-width: 4px; background: var(--bs-sun); }
  .progress .guess { box-sizing: border-box; border-right: 3px solid var(--ha-card-background, var(--card-background-color, #fff)); background: none; }
  .small { font-size: clamp(11px, 6.2cqi, 13px); line-height: 1.4; color: var(--secondary-text-color); }
  .small b { font-weight: 600; color: var(--primary-text-color); }
  .small span:last-child { margin-inline-start: auto; }
  .rim { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .rim path { fill: none; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
  .rim .ahead { stroke: var(--bs-rest); }
  .rim .gone, .rim .guess { stroke: var(--bs-sun); }
  .rim .guess { stroke-opacity: 0.38; }
  .rim .run { stroke: none; }
  .rim text { fill: var(--secondary-text-color); font-size: ${AXIS}px; font-weight: 600;
    text-anchor: middle; dominant-baseline: central; }
  .rim .time { font-weight: 400; font-variant-numeric: tabular-nums; }
  .sun { position: absolute; left: -22px; top: -22px; width: 44px; height: 44px; display: grid; place-items: center;
    cursor: grab; touch-action: none; outline: none; }
  .sun.fixed { pointer-events: none; }
  .sun:active { cursor: grabbing; }
  .sun i { box-sizing: border-box; width: 20px; height: 20px; border: 3.5px solid var(--bs-ring); border-radius: 50%;
    background: var(--bs-disc); transition: scale 0.15s; }
  .sun:active i { scale: 1.25; }
  .sun:focus-visible i, .sun:focus-visible svg { outline: 2px solid var(--bs-act-text); outline-offset: 3px; border-radius: 50%; }
  .sun svg { display: none; width: 22px; height: 22px; fill: var(--bs-moon); }
  .sun.moon i { display: none; }
  .sun.moon svg { display: block; }
  .sun-time { position: absolute; left: 0; top: 0; translate: -50% -50%; pointer-events: none; white-space: nowrap;
    font-size: 13px; line-height: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
  ${LOOK}
  [hidden] { display: none !important; }
  ${PICTURE_STYLE}
  ${SURFACES_STYLE}
`;

const MOON = 'M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.39 5.39 0 0 1-4.4 2.26 5.4 5.4 0 0 1-3.14-9.8C12.92 3.04 12.46 3 12 3Z';

const Base = globalThis.HTMLElement ?? class {};

export class BrightSideCard extends Base {
  // The time the sun was dragged to, null for now.
  _at = null;
  _dialog = null;
  // Pending attempts to read again, and how many there were, by what is read.
  _timers = {};
  _tries = {};
  // The plant to show, the first one when nobody says.
  plantId = null;
  // Set by Home Assistant while the dashboard around it is being edited.
  preview = false;
  // What there is to say about the code of this window: a key of the texts.
  stale = null;
  // Whether it is part of the page, which says what there is to say about all
  // of it, and whose colours the pop-ups take.
  onPage = false;
  // Said by the page: whether its pop-ups show short references (ADR-0002).
  _quips = false;
  // Of the page: the panels its list names as weak, and the one it points at.
  // The card has the corner on them too, beside what the sensors name.
  _weak = new Set();
  _spot = null;
  // Of the page: where a surface leads to, { href, follow }; then the house has
  // one field per surface. And the panels its list names, for whatever reason.
  _surfaces = null;
  _listed = new Set();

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
    // The colours of a new theme are there only after this.
    else if (before.themes !== hass.themes) requestAnimationFrame(() => this._render());
  }

  connectedCallback() {
    watchHands();
    this._timer = setInterval(() => this._refresh(), STEP);
    window.addEventListener(PLANT_CHANGED, this._reread);
    if (this._hass) {
      // A card that is moved while it reads does not ask again, but waits anew.
      this._wait();
      this._refresh();
    }
    // The time beside the sun is a clock.
    const tick = () => {
      this._clockTimer = setTimeout(() => {
        this._freshen();
        this._render();
        tick();
      }, MINUTE - (Date.now() % MINUTE) + 50);
    };
    tick();
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    window.removeEventListener(PLANT_CHANGED, this._reread);
    clearTimeout(this._clockTimer);
    clearTimeout(this._patience);
    this._patience = null;
    Object.values(this._timers).forEach(clearTimeout);
    this._tries = {};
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
    if (!this._hass || this._loading) return;
    follow(this._hass);
    this._loading = true;
    try {
      await this._load(this._hass);
    } finally {
      this._loading = false;
    }
    if (this._again) {
      this._again = false;
      await this._refresh();
    }
  }

  /** Somebody changed the plant: an answer that is on its way may be old. */
  _reread = () => {
    staleDays();
    this._again = Boolean(this._loading);
    return this._refresh();
  };

  async _load(hass) {
    this._wait();
    let lost = false;
    try {
      const plant = await within(ask(hass, 'layout', this.plantId));
      if (JSON.stringify(plant) !== JSON.stringify(this._plant)) this._take(plant);
    } catch (error) {
      lost = true;
      if (!this._plant) {
        this._error = ['not_found', 'unknown_command'].includes(error?.code) ? 'missing' : reasonOf(error, textFor(languageOf(hass)));
        this._drawn = null;
      }
    }
    this._freshen();
    this._render();
    if (this._plant) {
      const [shading, outlook] = await Promise.all([this._loadShading(), this._loadOutlook(), this._loadDay(hass)]);
      lost ||= !shading || !outlook;
      this._render();
    }
    this._readAgain('plant', () => this._refresh(), lost, true);
  }

  /** The values of today. What was there stays when no better answer comes. */
  async _loadDay(hass = this._hass) {
    const power = this._cells.map((c) => c.power).filter(Boolean);
    const irradiance = this._plant.facades.map((f) => f.irradiance).filter(Boolean);
    let day = null;
    try {
      day = await sharedDay(hass, {
        power, irradiance, forecast: [this._forecast.today, this._forecast.remaining_today].filter(Boolean),
      });
      this._day = day;
    } catch (error) {
      // Without the recorder the card still shows what is measured now.
      console.warn(`${CARD_TAG}: no values of today`, error);
    }
    let short = day ? shortOf(day, [...power, ...irradiance]) : { empty: true, holes: true };
    // At night there may be nothing to have; only an error is one then.
    if (day && !this._dawned(day)) short = { empty: false, holes: Boolean(day.failed) };
    // An answer with nothing in it is not believed at once: Home Assistant may
    // still be starting.
    if (!short.empty) {
      this._settled = true;
      clearTimeout(this._patience);
      this._patience = null;
    }
    // A single sensor without a value may have none all day; all of them, or
    // an error, are worth asking about for longer.
    this._readAgain('day', () => this._loadDay(), short.holes, short.empty);
    this._render();
  }

  /** Whether the panels could have delivered something today; true without a place. */
  _dawned({ start, end }) {
    const { latitude, longitude } = this._hass.config ?? {};
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return true;
    const now = Date.now();
    const { from, rise } = sunDay(now, start, end, latitude, longitude);
    return from !== null && (rise === null || now >= rise + WAKE);
  }

  /** Nobody waits for ever: after a while what is missing is said. */
  _wait() {
    if (this._settled || this._patience || !this.isConnected) return;
    this._patience = setTimeout(() => {
      this._settled = true;
      this._render();
    }, PATIENT);
  }

  /** Read once more before the next regular time; `on` also after many tries. */
  _readAgain(what, run, wanted, on) {
    clearTimeout(this._timers[what]);
    if (!wanted) return void (this._tries[what] = 0);
    const tries = this._tries[what] ?? 0;
    if (!this.isConnected || (!on && tries >= AGAIN.length)) return;
    this._tries[what] = tries + 1;
    this._timers[what] = setTimeout(run, AGAIN[Math.min(tries, AGAIN.length - 1)] * 1000);
  }

  /** After an update this window still has the old code. */
  _freshen() {
    // An answer may come when the card is gone, and with it the say.
    if (!this.isConnected) return;
    const said = freshen(this._plant?.frontend, { busy: this.preview });
    this.stale = said && { updated: 'staleUpdated', stuck: 'staleStuck' }[said];
  }

  /** Somebody does not want to wait for the next time. */
  retry() {
    if (!this._plant) {
      this._error = null;
      this._drawn = null;
      this._render();
    }
    return this._reread();
  }

  /** Load this window anew because somebody asked for it. */
  freshenNow() {
    return freshenNow(this._plant.frontend);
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

  /** False when there was no answer; what was known before stays. */
  async _loadShading() {
    try {
      this._shading = await within(ask(this._hass, 'shading', this.plantId));
      return true;
    } catch {
      // Without any, every shade counts as unknown, and nothing can be corrected.
      this._shading ??= null;
      return false;
    }
  }

  async _loadOutlook() {
    try {
      this._outlook = this._forecast.today ? outlookOf(await within(ask(this._hass, 'forecast', this.plantId))) : null;
      return true;
    } catch {
      // Without any, the sun stops at the present.
      this._outlook ??= null;
      return false;
    }
  }

  // --- Writing numbers ---------------------------------------------------

  _number(value, digits = 0) {
    return numberIn(this._hass, value, digits);
  }

  _clock(time, short = false) {
    return clockIn(this._hass, time, short);
  }

  // --- Building ----------------------------------------------------------

  _build() {
    const words = (this._words = textFor(languageOf(this._hass)));
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    const look = this._config.look ?? 'home-assistant';
    const card = html('ha-card', { className: look });
    // Home Assistant fades a card into the colours of a new theme.
    card.addEventListener('transitionend', (event) => {
      if (event.target === card && event.propertyName === 'background-color') this._render();
    });
    root.replaceChildren(html('style', { textContent: STYLE }), card);
    this._size?.disconnect();

    if (this.trouble) {
      card.append(html('div', { className: 'message' }, this._message(words)));
      return false;
    }

    const { latitude } = this._hass.config ?? {};
    const arranged = arrangedConfig(this._config, this._plant.arrangement);
    const layout = this._surfaces ? layoutOfSurfaces(this._plant, arranged, { latitude })
      : layoutOf(this._plant, arranged, { latitude, numbered: this.onPage });
    const options = {
      numbers: this._config.numbers !== false, radius: look === 'bubble' ? 8 : 4,
      ids: this.onPage, ...(this.onPage ? { largest: ON_PAGE } : {}),
    };
    const picture = this._surfaces ? new SurfacePicture(layout, words, { ...options, ...this._surfaces }) : new Picture(layout, words, options);
    if (this.onPage) {
      this._pointing(picture.root);
      picture.lightUp(this._spot);
    }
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
      guess: html('span', { className: 'guess' }),
      stale: html('div', { className: 'stale', hidden: true, attributes: { role: 'status' } },
        html('span'), button({ text: words('reload'), run: () => this.freshenNow() })),
      time: html('div', { className: 'sun-time', hidden: true, attributes: { 'aria-hidden': 'true' } }),
    };
    parts.bar = html('span', { className: 'progress' }, parts.guess, parts.fill);
    parts.head = html('button', { type: 'button', className: 'head', attributes: { 'aria-haspopup': 'dialog' } },
      html('span', { className: 'line big' }, parts.energy, parts.power),
      parts.bar,
      html('span', { className: 'line small' }, parts.left, parts.right));
    parts.head.addEventListener('click', () => this._open({ today: true }, parts.head));
    parts.sun = this._buildSun(words);
    card.append(
      parts.stale,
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

  /** What is there instead of a house. */
  _message(words) {
    const { trouble } = this;
    if (trouble === 'loading') return shapes(words, ['45%', '32px'], ['100%', '8px'], ['100%', '180px']);
    if (trouble === 'noSurface') return html('p', { textContent: words(trouble) });
    return failure(words, { what: words('notShown'), why: words(trouble), retry: () => this.retry() });
  }

  // --- The sun as a slider -----------------------------------------------

  _buildSun(words) {
    const sun = html('div', { className: 'sun', hidden: true, attributes: { role: 'slider', 'aria-label': words('drag') } },
      html('i'), svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: MOON })));
    const drag = (event) => {
      const track = this._track.filter((p) => p.time >= this._range.from && p.time <= this._range.to);
      const time = timeNear(track, this._onCard({ x: event.clientX, y: event.clientY }), this._at ?? this._range.home);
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
      if (!this._parts.sun.classList.contains('moon')) this._show(this._at ?? this._range.home);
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
    if (!this._range || !isPlain(event)) return;
    if (event.key === 'Escape' && this._at !== null) {
      event.stopPropagation();
      return void this._release();
    }
    const { from, to, home } = this._range;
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
    const before = this._at ?? home;
    const time = before + minutes * MINUTE;
    // The present is a stop on the way, and the last one without a forecast.
    const passed = this._at !== null && Number.isFinite(minutes) && (before - home) * (time - home) <= 0;
    if (this._sun.up && (passed || (time > home && to === home))) {
      this._held = false;
      return void this._show(null);
    }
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
    const to = this._range?.home;
    const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (from === null || to === undefined || still) return void this._show(null);
    const begin = performance.now();
    const length = Math.min(1400, 300 + (Math.abs(to - from) / MINUTE) * 2);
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

  /** Whether the sun is up, known also while there is no day. */
  _isUp(time) {
    const { latitude, longitude } = this._hass.config ?? {};
    return !Number.isFinite(latitude) || !Number.isFinite(longitude) || isUp(time, latitude, longitude);
  }

  _state(id) {
    return id ? numberOf(this._hass.states[id]) : null;
  }

  /**
   * Everything the tile shows, now (`at` null) or at a time of today:
   * { time, up, over, watts, kwh, delivered, remaining, tomorrow, direct }.
   * A time ahead has `measured` as well, what was delivered until now.
   */
  _values(at = null) {
    if (at !== null && at > Date.now()) return this._expected(at);
    const { _cells: cells, _day: day, _plant: plant, _forecast: forecast, _sun: sun } = this;
    const time = at ?? Date.now();
    const step = at === null ? null : Math.max(0, Math.min(Math.floor((at - day.start) / STEP), day.steps - 1));
    // A short gap says nothing about the panels; the slider passes over it.
    const read = (id) => (step === null ? this._state(id) : filled(day.series[id] ?? [])[step] ?? null);
    const watts = new Map(cells.map((c) => [c.key, read(c.power)]));
    const kwh = new Map(cells.map((c) => [c.key, energyOf(day, c.power, step === null ? undefined : step + 1)]));
    const up = at !== null || (sun?.up ?? this._isUp(time));
    const noon = day ? (day.start + day.end) / 2 : 0;
    // After sunset the day is over; before sunrise it has not begun. While the
    // day is not there, nothing can be said about it.
    const over = Boolean(day) && !up && time > (sun?.set ?? noon);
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
      direct: new Map(plant.facades.map((f) => [f.id, f.irradiance ? read(f.irradiance) : undefined])),
    };
  }

  /** What the forecast says about a time later today. */
  _expected(time) {
    const { _cells: cells, _plant: plant, _outlook: outlook } = this;
    const { delivered, tomorrow } = this._values();
    const now = Date.now();
    const sum = (from, to) => sumOf(cells.map((c) => energyBetween(outlook, outlook.watts.get(c.key), from, to)));
    return {
      time,
      up: true,
      over: false,
      ahead: true,
      watts: new Map(cells.map((c) => [c.key, expectedAt(outlook, outlook.watts.get(c.key), time)])),
      kwh: new Map(),
      measured: delivered ?? 0,
      delivered: (delivered ?? 0) + sum(now, time),
      // What a forecast that ends before the day does not know is not "nothing".
      remaining: outlook.complete ? sum(time, outlook.end) : null,
      tomorrow,
      direct: new Map(plant.facades.map((f) => [f.id, expectedAt(outlook, outlook.direct.get(f.id), time)])),
    };
  }

  _blocked(time) {
    const { latitude, longitude } = this._hass.config ?? {};
    return blockedAt(this._shading, Number.isFinite(latitude) ? sunAt(time, latitude, longitude) : null);
  }

  _name(cell) {
    return `${cell.surface.name}, ${cell.label ? this._words('panel', { label: cell.label }) : this._words('whole')}`;
  }

  _title(cell) {
    return cell.label ? `${cell.surface.name} ${cell.label}` : cell.surface.name;
  }

  /**
   * Whether the sensor for weak panels of its surface names a cell: a finding of
   * days. Without the sensor, and while it is unavailable, it names none.
   */
  _weakForDays({ surface, label }) {
    return Boolean(label && this._hass.states[surface.weak_panel]?.attributes?.panels?.includes(label));
  }

  // --- Drawing -----------------------------------------------------------

  _render() {
    if (!this._config || !this._hass) return;
    if (!this._drawn) {
      this._drawn = this._build() ? 'plant' : 'message';
      if (this._drawn === 'message') this.dispatchEvent(new CustomEvent('bright-side-update'));
    }
    // The last surface is gone, and with it what a pop-up was about.
    if (this._drawn !== 'plant') return void this._dialog?.closeDialog();
    // A tablet on the wall is never reloaded; without a connection at
    // midnight it would show yesterday as today.
    const now = Date.now();
    if (this._day && now >= this._day.end) {
      this._day = null;
      this._at = null;
      this._settled = false;
      clearTimeout(this._patience);
      this._patience = null;
      // Also when an answer about yesterday is still on its way.
      this._reread();
    }
    this._sun = this._sunDay(now);
    this._setRange(now);
    const values = this._values(this._at);
    this._renderStale();
    this._renderHead(values);
    this._renderHouse(values);
    this._renderRim();
    if (this._dialog) {
      const model = this._model(this._opened);
      if (model) this._dialog.update(model);
      else this._dialog.closeDialog();
    }
    // For the page around this card; while the sun is dragged nothing is new.
    if (this._at === null) this.dispatchEvent(new CustomEvent('bright-side-update'));
  }

  // --- For the page around the card ----------------------------------------

  /** Why there is no house to draw: a key of the texts, or what was said. Null when there is one. */
  get trouble() {
    if (this._error) return this._error;
    if (!this._plant) return 'loading';
    return this._plant.surfaces.length ? null : 'noSurface';
  }

  /** The plant as it was read last, also one without surfaces. Null before the first answer. */
  readPlant() {
    return this._plant ?? null;
  }

  /**
   * What the card knows, or null before the first answer. `settled` is whether
   * the day was asked for: without a `day` there is none then.
   */
  get insight() {
    if (this._drawn !== 'plant') return null;
    const { _plant: plant, _cells: cells, _day: day, _sun: sun, _shading: shading } = this;
    return {
      plant, cells, day, sun, shading, values: this._values(), blocked: this._blocked(Date.now()), dark: this._dark,
      outlook: this._outlook ?? null,
      settled: Boolean(this._settled),
    };
  }

  /** Of the page only: a card on a dashboard never has any. */
  setQuips(on) {
    if (this._quips === on) return;
    this._quips = on;
    const model = this._dialog && this._model(this._opened);
    if (model) this._dialog.update(model);
  }

  /** Of the page: the panels its list names as weak today. */
  setWeak(keys) {
    const weak = new Set(keys);
    if (weak.size === this._weak.size && [...weak].every((key) => this._weak.has(key))) return;
    this._weak = weak;
    if (this._drawn === 'plant') this._renderHouse(this._values(this._at));
  }

  /** Of the page: one field per surface in place of its panels. Each is a link to `href`, and `follow` takes the click. */
  showSurfaces(href, follow) {
    this._surfaces = { href, follow };
    this._drawn = null;
    this._render();
  }

  /** Of the page: all panels its list names. Their number is in the corner of their surface. */
  setListed(keys) {
    const listed = new Set(keys);
    if (listed.size === this._listed.size && [...listed].every((key) => this._listed.has(key))) return;
    this._listed = listed;
    if (this._drawn === 'plant') this._renderHouse(this._values(this._at));
  }

  /** Of the page: light up one panel, or the surface it is on, none with null; `reveal` scrolls to it. */
  highlight(key, { reveal = false } = {}) {
    this._spot = key;
    if (this._drawn !== 'plant') return;
    const { picture } = this._parts;
    picture.lightUp(key);
    if (reveal) picture.cells.get(key)?.element.scrollIntoView({ block: 'nearest', behavior: gently() });
  }

  /** Tell the page which panel or surface a mouse or the keyboard is on. */
  _pointing(root) {
    const tell = (by, target) => {
      const { cell, surface } = target?.closest?.('[data-cell], [data-surface]')?.dataset ?? {};
      this.dispatchEvent(new CustomEvent('bright-side-spot', { detail: { by, key: cell ?? null, surface } }));
    };
    root.addEventListener('pointerover', (event) => {
      if (event.pointerType === 'mouse') tell('hover', event.target);
    });
    root.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') tell('hover', null);
    });
    // Not after a click or a tap: the panel would stay lit behind its pop-up.
    root.addEventListener('focusin', (event) => {
      if (event.target.matches?.(':focus-visible') ?? true) tell('focus', event.target);
    });
    root.addEventListener('focusout', () => tell('focus', null));
  }

  /** Draw the plant with an arrangement that has just been stored. */
  arrange(arrangement) {
    this._take({ ...this._plant, arrangement });
    this._render();
  }

  /** Open the pop-up of a panel; the focus goes back to `opener`. */
  openCell(key, opener) {
    this._open({ cell: key }, opener);
  }

  /**
   * The times the sun can be dragged to: { from, home, to }. As far back as
   * there are values, ahead as far as the forecast goes; `home` is the present.
   */
  _setRange(now) {
    const { _sun: sun, _day: day } = this;
    this._range = null;
    if (sun?.from !== null && sun?.from !== undefined) {
      const last = day.start + lastStep(day, this._cells.map((c) => c.power)) * STEP;
      const begin = Math.max(sun.from, day.start);
      const home = Math.min(Math.max(now, begin), sun.to);
      const from = last >= begin ? begin : home;
      const to = Math.max(home, Math.min(sun.to, this._outlook?.end ?? 0));
      if (to > from) this._range = { from, home, to };
    }
    if (!this._range) this._at = null;
    else if (this._at) this._at = Math.min(Math.max(this._at, this._range.from), this._range.to);
  }

  _renderStale() {
    const { stale } = this._parts;
    stale.hidden = !this.stale || this.onPage;
    const said = this.stale ? this._words(this.stale) : '';
    // Said again every minute, a screen reader would read it out every minute.
    if (stale.firstChild.textContent !== said) stale.firstChild.textContent = said;
  }

  _renderHead(values) {
    const { _parts: parts, _words: words } = this;
    const { share, sure, left, right } = headline(values);
    const energy = `${this._number(values.delivered, 1)}\u00a0kWh`;
    parts.head.classList.toggle('guess', Boolean(values.ahead));
    if (values.ahead) {
      const [before, after] = words('about', { value: '\0' }).split('\0');
      parts.energy.replaceChildren(html('small', { textContent: before }), energy, after);
    } else parts.energy.textContent = energy;
    parts.power.textContent = values.up ? `${this._number(sumOf(values.watts.values()))}\u00a0W` : '';
    // A time without a recorded forecast keeps the place of the bar free:
    // a tile that changes its height moves the sun away under the finger.
    parts.bar.hidden = share === null && !this._forecast.remaining_today;
    parts.bar.style.visibility = share === null ? 'hidden' : '';
    parts.fill.style.width = `${(sure ?? 0) * 100}%`;
    parts.fill.hidden = !sure;
    parts.guess.style.width = `${(share ?? 0) * 100}%`;
    parts.guess.hidden = !values.ahead || !share;
    parts.left.textContent = words(left.key);
    parts.right.replaceChildren(...this._emphasized(right));
  }

  /** A text whose number stands out. */
  _emphasized(part) {
    if (!part) return [];
    const [before, after] = this._words(part.key, { value: '\0' }).split('\0');
    const [unit, ...rest] = after.trimStart().split(' ');
    return [before, html('b', { textContent: `${this._number(part.value, 1)}\u00a0${unit}` }), rest.length ? ` ${rest.join(' ')}` : ''];
  }

  _renderHouse(values) {
    this._parts.picture.root.classList.toggle('guess', Boolean(values.ahead));
    if (this._surfaces) this._renderSurfaces(values);
    else this._renderPanels(values);
    this._renderFacades(values);
  }

  /** On the page: the energy of every surface until the time shown, and its share of the whole day. */
  _renderSurfaces({ time, up, over, ahead, kwh }) {
    const { _words: words, _cells: cells, _day: day, _sun: sun, _forecast: forecast } = this;
    const now = Date.now();
    // Before sunrise and while inverters wake up nothing is missing.
    const asleep = (at) => (!up && !over) || (Boolean(sun) && (sun.from === null || (sun.rise !== null && at < sun.rise + WAKE)));
    const surfaces = surfacesAt(cells, {
      today: this._at === null ? kwh : new Map(cells.map((c) => [c.key, energyOf(day, c.power)])),
      then: kwh, outlook: this._outlook, now, at: this._at ?? now, over, asleep: asleep(now), planned: Boolean(forecast.today),
    });
    this._parts.picture.setFields(new Map(this._plant.surfaces.map(({ id, name }) => {
      const { energy, share } = surfaces.get(id);
      const waiting = energy === null && !this._settled;
      const count = [...this._listed].filter((key) => surfaceOf(key) === id).length;
      const exact = `${this._number(energy, 1)}\u00a0kWh`;
      const amount = waiting ? words('loading') : energy === null ? words(asleep(time) ? 'noChart' : 'unknown')
        : ahead ? words('about', { value: exact }) : exact;
      return [id, {
        value: waiting ? '' : this._number(energy, 1),
        unit: energy === null ? '' : '\u00a0kWh',
        share, count, unknown: energy === null && !waiting && !asleep(time),
        label: [
          `${name}: ${amount}`, energy !== null && share !== null && !over && words('ofToday', { value: this._number(share * 100) }), count && words('needsYou', { count }),
        ].filter(Boolean).join(', '),
      }];
    })));
  }

  _renderPanels(values) {
    const { _parts: parts, _words: words, _cells: cells } = this;
    // At night the panels show their day instead of a field of zeros.
    const { up, over, ahead, watts, kwh, time } = values;
    const shown = over ? kwh : watts;
    // By yield per rated watt: a whole surface is no better for being big.
    const most = over ? Math.max(...cells.map((c) => (kwh.get(c.key) ?? 0) / c.rated), 1e-9) : 1;
    const states = over ? new Map() : shadeOf(cells, watts, this._blocked(time));
    parts.picture.setCells(new Map(cells.map((c) => {
      const value = shown.get(c.key) ?? null;
      const exact = `${this._number(value, over ? 1 : 0)}\u00a0${over ? 'kWh' : 'W'}`;
      const amount = value === null ? words('unknown') : ahead ? words('about', { value: exact }) : exact;
      const moment = states.get(c.key);
      // One moment is no finding: less than the neighbours is only said, never marked.
      const less = !ahead && moment === 'weak';
      const days = this._weakForDays(c);
      const listed = this.onPage && value !== null && this._weak.has(c.key);
      // At night nothing is missing. A silent panel keeps its own sign.
      const state = value === null && (up || over) ? 'unknown'
        : days || listed ? 'weak'
        : moment === 'known' ? 'known'
        : undefined;
      const said = moment === 'known' ? 'knownShade' : less ? (this._at === null ? 'lessNow' : 'lessThen') : undefined;
      // What the corner stands for.
      const marked = days ? 'weakDays' : listed && !less ? 'weakToday' : undefined;
      return [c.key, {
        // Before sunrise there is nothing to tell, and zeros are no news.
        text: up || over ? this._number(value, over ? 1 : 0) : '',
        share: (value ?? 0) / c.rated / most,
        state,
        label: [`${this._name(c)}: ${amount}`, said && words(said), marked && words(marked)].filter(Boolean).join(', '),
      }];
    })));
  }

  _renderFacades({ up, direct, time }) {
    const { _parts: parts, _words: words } = this;
    const { latitude, longitude } = this._hass.config ?? {};
    const sun = up && Number.isFinite(latitude) ? sunAt(time, latitude, longitude) : null;
    for (const facade of this._plant.facades) {
      const strength = sun ? glow(incidence(sun, facade.azimuth, facade.tilt), direct.get(facade.id)) : 0;
      parts.picture.setBar(facade.id, strength, `${facade.name}: ${words(strength === null ? 'unknown' : strength >= LIT ? 'inSun' : 'notInSun')}`);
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
    // A card that has just been built has no height yet; it is measured again
    // when it gets one.
    if (Math.min(w, h) < 2 * RIM || !matrix) return;
    const { house, turn } = parts.picture.layout;
    const middle = this._onCard(new DOMPoint(house.x + house.w / 2, house.y + house.h / 2).matrixTransform(matrix));
    // The rim is drawn inside of the border of the card.
    const border = parts.card.clientLeft;
    const style = getComputedStyle(parts.card);
    this._dark = isDark(style.backgroundColor, hass.themes?.darkMode);
    parts.card.classList.toggle('dark', this._dark);
    const frame = {
      w: w - 2 * border, h: h - 2 * border, cx: middle.x, cy: middle.y,
      radius: Number.parseFloat(style.borderTopLeftRadius) || 0,
    };
    const drawing = [];
    const now = Date.now();
    const time = this._at ?? now;
    const { latitude, longitude } = hass.config ?? {};
    this._track = sun?.path.length
      ? trackOf(frame, LINE, sun.path.map((p) => ({ time: p.time, angle: p.azimuth - turn })))
      : [];
    const up = this._at !== null || sun?.up;
    parts.sun.hidden = parts.time.hidden = !sun;
    const spot = !sun ? null
      : up && this._track.length ? pointAt(this._track, time)
      : edgePoint(frame, LINE, drawnAzimuth(time, latitude, longitude) - turn);
    if (this._track.length) {
      const line = (name, from, to) => {
        const between = this._track.filter((p) => p.time > from && p.time < to);
        const points = [pointAt(this._track, from), ...between, pointAt(this._track, to)];
        const d = points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');
        drawing.push(svg('path', { class: name, d }));
      };
      const { from, to } = sun;
      line('ahead', from, to);
      if (time > now) line('guess', Math.max(from, now), time);
      const gone = Math.min(time, now, to);
      if (gone > from) line('gone', from, gone);
    }
    const runs = this._ends(frame, turn, spot);
    drawing.push(...runs.flatMap(({ run, content, name }) => {
      const written = svg('text', { class: 'time' }, svg('textPath', { href: `#${name}`, startOffset: '50%' }));
      written.firstChild.textContent = content;
      const d = run.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');
      return [svg('path', { class: 'run', id: name, d }), written];
    }));
    const taken = runs.flatMap(({ run }) => boxesOf(run, AXIS));
    if (sun) taken.push(this._renderSun(frame, spot, up, taken));
    // A letter is where it is; when a time needs the place, it is left out.
    ['north', 'east', 'south', 'west'].forEach((name, i) => {
      const at = edgePoint(frame, LETTERS, i * 90 - turn);
      if (!taken.some((box) => hits(box, { ...at, w: 10, h: 10 }, 3))) drawing.push(text(words(name), at));
    });
    parts.rim.replaceChildren(...drawing);
  }

  /** Sunrise and sunset, written in line with the ends of the line. */
  _ends(frame, turn, spot) {
    const { rise, set, path } = this._sun ?? {};
    if (!Number.isFinite(rise) || !Number.isFinite(set)) return [];
    // There is no room for "AM", and nobody takes sunrise for the evening.
    const texts = [rise, set].map((time) => this._clock(time, true));
    const widths = texts.map((t) => Math.ceil([...t].reduce((sum, c) => sum + (/\d/.test(c) ? DIGIT : COLON), 0)));
    const runs = endRuns(frame, {
      inset: LINE, inner: LETTERS, ends: endsOf(path.map((p) => p.azimuth - turn)), widths,
      sun: { ...spot, w: 2 * RING, h: 2 * RING },
    });
    return runs.map((run, i) => ({ run, content: texts[i], name: ['rise', 'set'][i] }));
  }

  /** What a time on the edge must not cover, as boxes on the card. */
  _content() {
    const { card } = this._parts;
    return [...card.querySelectorAll('.title, .energy, .power, .progress, .small span, .frame, .field, .bar')].flatMap((element) => {
      const r = element.getBoundingClientRect();
      if (!r.width || !r.height) return [];
      const [a, b] = [this._onCard({ x: r.left, y: r.top }), this._onCard({ x: r.right, y: r.bottom })];
      return [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: b.x - a.x, h: b.y - a.y }];
    });
  }

  /** The ring with its time; returns the box of the time. */
  _renderSun(frame, spot, up, taken) {
    const { _parts: parts, _words: words, _range: range } = this;
    const time = this._at ?? Date.now();
    const { sun, time: label } = parts;
    sun.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px)`;
    sun.classList.toggle('moon', !up);
    sun.classList.toggle('fixed', !range);
    sun.setAttribute('tabindex', range ? 0 : -1);
    const minutes = (t) => Math.round((t - this._day.start) / MINUTE);
    const home = range?.home ?? time;
    sun.setAttribute('aria-disabled', String(!range));
    sun.setAttribute('aria-valuemin', minutes(range?.from ?? time));
    sun.setAttribute('aria-valuemax', minutes(range?.to ?? time));
    sun.setAttribute('aria-valuenow', minutes(this._at ?? home));
    const clock = this._clock(time);
    sun.setAttribute('aria-valuetext',
      this._at === null ? `${words('now')}, ${clock}${up ? '' : `, ${words('sunDown')}`}`
      : this._at > Date.now() ? `${clock}, ${words('forecast')}` : clock);

    // While it moves only every fifth minute, or nobody could read it.
    label.textContent = this._at === null ? clock : this._clock(Math.round(time / STEP) * STEP);
    const box = besideSun(frame, {
      inset: LINE, spot, ring: RING, w: label.offsetWidth, h: 11, blocks: [...this._content(), ...taken],
    });
    label.style.transform = `translate(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px) rotate(${box.turn}deg)`;
    return box;
  }

  // --- Pop-ups -----------------------------------------------------------

  /** `what` is { today }, { cell: key } or { facade: id }. */
  _open(what, opener) {
    const model = this._model(what);
    if (!model) return;
    this._opened = what;
    this._note = null;
    openDialog(this, {
      look: this._config.look ?? 'home-assistant',
      dark: this._dark,
      page: this.onPage,
      words: this._words,
      model,
      opener,
      opened: (dialog) => (this._dialog = dialog),
      closed: () => (this._dialog = null),
    });
  }

  /** What a pop-up shows: always the present, and the course of the day. Null when it is about something that is gone. */
  _model(what) {
    const values = this._values();
    if (what.today) return this._todayModel(values);
    const facade = what.facade && this._plant.facades.find((f) => f.id === what.facade);
    if (facade) return this._facadeModel(facade, values);
    const cell = what.cell && this._cells.find((c) => c.key === what.cell);
    return cell ? this._cellModel(cell, values) : null;
  }

  _todayModel({ delivered, remaining, tomorrow, over }) {
    const { _words: words, _forecast: forecast, _hass: hass } = this;
    const kwh = (value) => `${this._number(value, 1)}\u00a0kWh`;
    const morning = forecast.today ? atSunrise(this._day, forecast.today, this._sun?.rise) : null;
    return {
      title: words('today'),
      chart: this._chart(this._cells.map((c) => c.power), 'W', forecast.today && (hass.states[forecast.today]?.attributes?.watts ?? {})),
      rows: [
        [words('rowDelivered'), kwh(delivered)],
        ...(over || remaining === null || remaining < 0.05 ? [] : [[words('rowToCome'), words('about', { value: kwh(remaining) })]]),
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
      chart: this._chart([facade.irradiance], 'W/m²', this._ahead((outlook) => outlook.direct.get(facade.id))),
      rows: [[words('rowSun'), `${this._number(direct.get(facade.id))}\u00a0W/m²`]],
      buttons: this._history(facade.irradiance),
    };
  }

  _cellModel(cell, { over, watts, kwh, time }) {
    const words = this._words;
    const amount = over ? (v) => `${this._number(v, 2)}\u00a0kWh` : (v) => `${this._number(v)}\u00a0W`;
    const best = bestOf(this._cells, over ? kwh : watts).get(cell.surface.id);
    const rows = [[words('today'), `${this._number(kwh.get(cell.key), 2)}\u00a0kWh`]];
    if (!over) rows.unshift([words('now'), amount(watts.get(cell.key))]);
    if (cell.surface.panels.length > 1) {
      rows.push([words('rowBest'), `${amount(best.value)} (${best.cell.label})`]);
    }
    const days = this._weakForDays(cell);
    let less = false;
    if (!over) {
      const blocked = this._blocked(time).get(cell.key) ?? 0;
      const state = shadeOf(this._cells, watts, new Map([[cell.key, blocked]])).get(cell.key);
      const shade = Math.round(blocked * 100);
      const some = shade >= 10;
      const key = state === 'weak' ? (some ? 'shadeMore' : 'shadeNew') : some ? 'shadeKnown' : 'shadeNone';
      // No quip for a panel that reports nothing.
      const dark = this.onPage && this._quips && key === 'shadeKnown' && (watts.get(cell.key) ?? null) !== null;
      rows.push([words('rowShade'), words(key, { value: shade }), ...(dark ? [words('quipDark')] : [])]);
      less = state === 'weak';
    }
    // The finding of days says more than the moment, and only it is a warning.
    const note = days ? words('fault') : less ? words('weakNote') : '';
    return {
      title: this._title(cell),
      chart: this._chart([cell.power], 'W', this._ahead((outlook) => outlook.watts.get(cell.key))),
      rows,
      note: this._note?.text ?? note,
      mark: this._note ? (this._note.ok ? 'ok' : 'problem') : days ? 'notice' : null,
      buttons: [...this._history(cell.power), ...this._corrections(cell)],
    };
  }

  /** Whether somebody can be asked to call the shade of a panel normal now. */
  mayAccept(cell) {
    const { latitude, longitude } = this._hass.config ?? {};
    const sun = Number.isFinite(latitude) ? sunAt(Date.now(), latitude, longitude) : null;
    return Boolean(this._hass.user?.is_admin) && canAccept(cell, sun, this._shading);
  }

  /** Correcting what was learned is for administrators, as the command is. */
  _corrections(cell) {
    const words = this._words;
    if (!this._hass.user?.is_admin || !this._shading) return [];
    const send = (action) => async () => {
      const said = await this.correct(cell, action);
      // Somebody may have gone on to another panel meanwhile.
      if (this._opened?.cell === cell.key) this._note = said;
      this._render();
    };
    const name = this._title(cell);
    return [
      { name: 'forget', text: words('forget'), sure: this.question('forget', name), run: send('forget') },
      ...(this.mayAccept(cell)
        ? [{ name: 'accept', text: words('accept'), className: 'main', sure: this.question('accept', name), run: send('accept') }] : []),
    ];
  }

  /**
   * What is asked before a correction. Neither has an undo: "normal" holds until
   * later sunny days say otherwise (ADR-0004), and learning again deletes
   * everything that was learned about the panel.
   */
  question(action, name) {
    const words = this._words;
    return {
      question: words(`${action}Ask`, { panel: name }), text: words(`${action}Then`), no: words(`${action}No`), yes: words(`${action}Yes`),
      harmless: action === 'accept',
    };
  }

  /** `accept` the shade of a panel or `forget` it; returns what came of it: { ok, text }. */
  async correct(cell, action) {
    const words = this._words;
    try {
      await this._hass.callWS({
        type: `bright_side/shading/${action}`, entry_id: this._plant.entry_id, surface: cell.surface.id, panel: cell.label,
      });
      await this._loadShading();
      return { ok: true, text: words(action === 'accept' ? 'accepted' : 'forgotten') };
    } catch (error) {
      return { ok: false, text: error?.code === 'no_value' ? words('noValue') : reasonOf(error, words) };
    }
  }

  _history(entityId) {
    if (!entityId) return [];
    return [{ name: 'more', text: this._words('more'), className: 'plain', run: () => {
      // Ours first: it lies above everything Home Assistant can open.
      this._dialog?.closeDialog();
      this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId } }));
    } }];
  }

  /** What the outlook says about one panel or facade, as `_chart` takes it. */
  _ahead(pick) {
    return this._outlook && barsAhead(this._outlook, pick(this._outlook));
  }

  /** The course of the day; `forecast` is { ISO time: value }, or nothing where no forecast is chosen. */
  _chart(ids, unit, forecast) {
    const { _day: day, _sun: sun, _words: words } = this;
    const sensors = ids.filter(Boolean);
    if (!sensors.length) return null;
    // Still being read: neither a hole nor nothing.
    if (!this._settled && !sensors.some((id) => day?.series[id]?.some((v) => v !== null))) return { waiting: true };
    if (!day) return null;
    const from = Math.max(sun?.from ?? day.start, day.start);
    const to = Math.min(sun?.to ?? day.end, day.end);
    const now = Date.now();
    const dim = dimmed(this._hass.config, curveOf(forecast));
    const slots = barsOf(day, sensors, from, to, forecast ?? {}).map(({ time, value, ahead }) => ({
      ...slotOf({ time, measured: ahead ? null : value, forecast: ahead ? value : null, dim: dim(time) }, now, Boolean(forecast)),
      name: this._clock(time), compared: null, note: null,
    }));
    const best = slots.reduce((a, b) => ((b.measured ?? -1) > (a?.measured ?? -1) ? b : a), null);
    return {
      slots, unit, top: topOf(slots), now: placeOf(now, slots),
      ticks: ticksOf(slots, this._hass, (time) => this._clock(time, true)),
      write: (value) => this._number(value),
      names: { measured: words('measured'), expected: words('expected'), unknown: words('noData') },
      label: best && best.measured !== null
        ? words('chart', { value: `${this._number(best.measured)}\u00a0${unit}`, time: best.name }) : words('noChart'),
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
