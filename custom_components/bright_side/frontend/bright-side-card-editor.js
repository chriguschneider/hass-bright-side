// The visual editor of the card. Its picture is the one of the card, with
// panels, obstacles and whole surfaces that can be dragged. Everything also
// works by tapping and with the arrow keys: a finger is wider than a panel on
// a phone, and not everybody can drag. Only facades stay where their direction
// puts them; they can be tapped, and added where there is none.

import { follow, PLANT_CHANGED, tellChanged } from './changes.js';
import { COLORS } from './colors.js';
import {
  arrangedConfig, byId, isArranged, settingsOf, validateConfig, withFacade, withNewObstacle, withObstacle, withOptions,
  withoutArrangement, withoutLayout, withoutObstacle, withoutSurface, withPanel, withSettings, withSurface,
} from './config.js';
import { ask } from './day.js';
import { nameFor, nameKey, plantWhen, removeFacade, saveFacade } from './facades.js';
import { languageOf } from './format.js';
import { holdWhile } from './fresh.js';
import { isHidden, layoutOf, STEP } from './layout.js';
import { button, cellKey, html, Picture, PICTURE_STYLE, svg } from './picture.js';
import { textFor } from './text.js';

export const EDITOR_TAG = 'bright-side-card-editor';

// Pixels a pointer has to travel before a tap becomes a drag.
const DRAG_FROM = 5;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const KINDS = ['dormer', 'chimney', 'window'];
// What stands where it is and can only be tapped.
const FIXED = ['facade', 'spot'];
const half = (value) => Math.round(value * 2) / 2;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
// What went wrong has to be seen, also on a phone where it is below the button.
const tell = (note, message) => {
  note.textContent = message;
  note.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
};

const STYLE = `
  :host { display: block; }
  h3 { margin: 16px 0 4px; font-size: 1em; font-weight: 500; }
  p { margin: 4px 0 8px; color: var(--secondary-text-color); }
  .area { border: 1px solid var(--divider-color); border-radius: 8px; padding: 4px; }
  .buttons { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0; }
  button { font: inherit; color: var(--primary-text-color); background: none; border: 1px solid var(--primary-color);
    border-radius: 22px; min-height: 44px; padding: 0 16px; cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--primary-color); }
  button:disabled { opacity: 0.5; cursor: default; }
  button.sure { border-color: var(--error-color, #db4437); }
  h3:focus { outline: none; }
  /* The tabs of the page lie over its lower edge. */
  button, p, .settings { scroll-margin-bottom: calc(8px + var(--bs-below, 0px)); }
  /* On the page: its steps of text, and buttons like the others there. */
  :host(.page) h3 { margin: 16px 0 8px; font-size: 15px; font-weight: 600; }
  :host(.page) p { margin: 0 0 8px; }
  :host(.page) .area { border-radius: 16px; padding: 8px; }
  :host(.page) button { border: 0; background: color-mix(in srgb, var(--primary-text-color) 7%, transparent); }
  :host(.page) button:active { background: color-mix(in srgb, var(--primary-text-color) 15%, transparent); }
  :host(.page) button.main { background: var(--bs-panel); color: var(--bs-on-panel); font-weight: 600; }
  :host(.page) button.sure { box-shadow: inset 0 0 0 2px var(--error-color, #db4437); }
  :host(.page) button:focus-visible { outline: 2px solid var(--primary-text-color); outline-offset: 2px; }
  :host { --bs-line: color-mix(in srgb, var(--bs-panel) 45%, transparent);${COLORS} }
  ${PICTURE_STYLE}
  svg.house .value.long { font-size: 10px; }
  svg.house .fill, svg.house .track { display: none; }
  svg.house .obstacle { pointer-events: auto; }
  svg.house .name { fill: var(--primary-text-color); }
  svg.house [data-focus] { cursor: grab; outline: none; }
  svg.house .handle { fill: var(--bs-panel); fill-opacity: 0.12; }
  svg.house .handle.chosen, svg.house .handle:focus-visible { fill-opacity: 0.3; }
  svg.house .obstacle.chosen rect, svg.house .obstacle.chosen path, svg.house .obstacle:focus-visible path,
  svg.house .obstacle:focus-visible rect { stroke: var(--primary-color); stroke-width: 2.5; }
  svg.house .cell.chosen .panel { stroke: var(--primary-text-color); stroke-width: 2.5; }
  svg.house.placing .block:not(.placing), svg.house.placing .facade { opacity: 0.25; }
  svg.house .facade[data-focus] { cursor: pointer; }
  svg.house .facade .bar, svg.house .facade:hover .bar { fill: var(--bs-rest); }
  svg.house .facade:hover .bar, svg.house .facade:active .bar { fill: color-mix(in srgb, var(--bs-panel) 42%, transparent); }
  svg.house .facade.off .bar { fill: transparent; stroke: var(--bs-panel); }
  svg.house .facade.off .along { fill: var(--secondary-text-color); }
  svg.house .facade.chosen .bar { stroke: var(--primary-text-color); stroke-width: 2.5; }
  svg.house .slot, svg.house .spot:not(.chosen) .bar { fill: color-mix(in srgb, var(--primary-color) 14%, var(--card-background-color, #fff)); stroke: var(--primary-color);
    stroke-dasharray: 3 3; cursor: pointer; }
  svg.house .spot:not(.chosen) .bar { stroke-width: 1.5; }
  svg.house .spot:focus-visible .bar { stroke: var(--primary-text-color); stroke-width: 2.5; }
  svg.house .dragged { opacity: 0.8; pointer-events: none; }
  svg.house .origin { opacity: 0.3; }
`;

const Base = globalThis.HTMLElement ?? class {};

export class BrightSideCardEditor extends Base {
  // The plant to arrange, the first one when nobody says.
  plantId = null;
  // On the page this edits the arrangement of the house itself, and nothing
  // but that.
  arrangeOnly = false;
  // The form of Home Assistant, which the page cannot count on.
  createForm = () => document.createElement('ha-form');

  setConfig(config) {
    const next = validateConfig(config);
    // The dialog hands every change back; drawing it again would end a drag
    // or take the cursor out of a field.
    if (JSON.stringify(next) === JSON.stringify(this._config)) return;
    this._config = next;
    this._drag = null;
    this._open = null;
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      follow(hass);
      this._load();
    }
    else for (const form of [this._general, this._chosenForm]) if (form) form.hass = hass;
  }

  connectedCallback() {
    window.addEventListener(PLANT_CHANGED, this._reread);
    // In a dialog there is always something to lose. The page is left open on
    // this tab, and tells itself what is not saved yet.
    this._letGo = holdWhile(() => !this.arrangeOnly || Boolean(this._chosen || this._drag || this._working));
  }

  disconnectedCallback() {
    this._letGo?.();
    window.removeEventListener(PLANT_CHANGED, this._reread);
  }

  async _load() {
    try {
      this._plant = await ask(this._hass, 'layout', this.plantId);
    } catch {
      this._failed = true;
    }
    this._render();
  }

  /** Somebody changed the plant, maybe in another window. */
  _reread = async () => {
    if (!this._hass || this._working) return;
    const plant = await ask(this._hass, 'layout', this.plantId).catch(() => null);
    if (!plant || this._working || JSON.stringify(plant) === JSON.stringify(this._plant)) return;
    // Drawing anew would take the panel out of the hand.
    if (this._drag) return void setTimeout(this._reread, 1000);
    this._plant = plant;
    this._render();
  };

  _save(config) {
    this._config = config;
    this._render();
    this.dispatchEvent(new CustomEvent('config-changed', { bubbles: true, composed: true, detail: { config } }));
  }

  /** The arrangement of the house, if this is a card that may follow it. */
  get _house() {
    const stored = this.arrangeOnly ? null : this._plant?.arrangement;
    return stored && isArranged(stored) ? stored : null;
  }

  /**
   * What is drawn: of a card without an arrangement, that of the house. By ID,
   * whatever was written, so that what is saved outlives a new name.
   */
  get _shown() {
    return byId(arrangedConfig(this._config, this._house), this._plant?.surfaces ?? []);
  }

  /**
   * Save a changed arrangement. It is complete, as it was drawn. One that is
   * back to automatic still has to be one, or the house would show again.
   */
  _arrange(config) {
    this._save(this._house && !isArranged(config) ? { ...config, surfaces: {} } : config);
  }

  _changeGeneral({ rotate, ...value }) {
    const turn = Number(rotate ?? 0);
    if (turn === (this._shown.rotate ?? 0)) this._save(withOptions(this._config, value));
    else this._arrange(withOptions(this._shown, { ...value, rotate: turn }));
  }

  _render() {
    if (!this._hass || !this._config) return;
    const words = (this._words = textFor(languageOf(this._hass)));
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    const focus = root.activeElement?.dataset?.focus;
    if (!this._body) {
      // The general form stays: rebuilding it would take the cursor away
      // while somebody types the title.
      const select = (options) => ({
        select: { mode: 'dropdown', options: Object.entries(options).map(([value, key]) => ({ value, label: words(key) })) },
      });
      this._general = this._form(
        [
          ...(this.arrangeOnly ? [] : [
            { name: 'title', selector: { text: {} } },
            { name: 'facades', selector: { boolean: {} } },
            { name: 'numbers', selector: { boolean: {} } },
            { name: 'look', selector: select({ 'home-assistant': 'lookHomeAssistant', bubble: 'lookBubble' }) },
          ]),
          { name: 'rotate', selector: select({ 0: 'rotate0', 90: 'rotate90', 180: 'rotate180', 270: 'rotate270' }) },
        ],
        (value) => this._changeGeneral(value),
      );
      this._body = html('div');
      this._hintLine = html('p');
      this._area = html('div', { className: 'area' });
      // Its width is known only once it is on the screen.
      if (globalThis.ResizeObserver) new ResizeObserver(() => this._fit()).observe(this._area);
      this._panel = html('div', { className: 'settings' });
      this._tools = html('div');
      root.replaceChildren(html('style', { textContent: STYLE }), this._general, this._body);
    }
    const { title, facades, numbers, look, rotate } = this._shown;
    this._general.data = {
      title, facades: facades !== false, numbers: numbers !== false, look: look ?? 'home-assistant', rotate: String(rotate ?? 0),
    };
    if (!this._plant) {
      this._body.replaceChildren(html('p', { textContent: words(this._failed ? 'missing' : 'loading') }));
      return;
    }
    if (!this._plant.surfaces.length) {
      this._body.replaceChildren(html('p', { textContent: words('noSurface') }));
      return;
    }
    if (this._panel.parentNode !== this._body) {
      this._body.replaceChildren(
        this.arrangeOnly ? '' : html('h3', { textContent: words('arrange') }), this._hintLine, this._area, this._panel, this._tools,
      );
    }
    this._area.replaceChildren(this._draw());
    this._fit();
    this._hintLine.textContent = this._hint().map((key) => words(key)).join(' ');
    this._renderPanel();
    this._tools.replaceChildren(...this._buttons());
    if (focus) root.querySelector(`[data-focus='${CSS.escape(focus)}']`)?.focus({ preventScroll: true });
  }

  /** The keys of what there is to say about the picture. */
  _hint() {
    const about = { panel: 'hintPanel', obstacle: 'hintObstacle', facade: 'hintFacade', spot: 'hintSpot' }[this._chosen?.kind];
    if (about) return [about];
    const following = this._house && !isArranged(this._config);
    const { bars, spots } = this._layout;
    return [following ? 'hintHouse' : 'hint', ...(bars.length ? ['hintFacades'] : []), ...(spots.length ? ['hintSpots'] : [])];
  }

  _fit() {
    this._picture?.fit(this._picture.root.clientWidth || this._picture.root.getBoundingClientRect().width);
  }

  /** Facades belong to the integration, and changing it is for administrators. */
  get _mayAdd() {
    return Boolean(this._hass.user?.is_admin);
  }

  _form(schema, changed) {
    const form = this.createForm();
    form.hass = this._hass;
    form.schema = schema;
    form.computeLabel = (field) => this._words(field.name);
    form.addEventListener('value-changed', (event) => {
      event.stopPropagation();
      changed(event.detail.value);
    });
    return form;
  }

  // --- The picture -------------------------------------------------------

  _draw() {
    const words = this._words;
    const layout = (this._layout = layoutOf(this._plant, this._shown, {
      latitude: this._hass.config?.latitude, names: true, spots: this._mayAdd, around: STEP.x,
    }));
    const picture = (this._picture = new Picture(layout, words, { margin: 4, labels: true }));
    const { root } = picture;
    if (this._chosen && !this._find(this._chosen)) this._chosen = null;
    const chosen = JSON.stringify(this._chosen ?? null);
    const mark = (element, item, label) => {
      element.dataset.focus = JSON.stringify(item);
      element.setAttribute('tabindex', '0');
      element.setAttribute('role', 'button');
      element.setAttribute('aria-label', label);
      element.setAttribute('aria-pressed', String(chosen === JSON.stringify(item)));
      element.classList.toggle('chosen', chosen === JSON.stringify(item));
    };
    for (const block of layout.blocks) {
      const { surface } = block;
      const group = picture.blocks.get(surface.id);
      const handle = svg('rect', { class: 'handle', width: block.w, height: 16, rx: 5 });
      mark(handle, { kind: 'surface', surface: surface.id }, surface.name);
      group.append(handle);
      for (const panel of surface.panels) {
        const { element } = picture.cells.get(cellKey(surface.id, panel.label));
        mark(
          element,
          { kind: 'panel', surface: surface.id, label: panel.label },
          `${surface.name}, ${words('panel', { label: panel.label })}`,
        );
      }
      for (const obstacle of block.obstacles) {
        const element = group.querySelector(`[data-obstacle='${obstacle.index}']`);
        mark(element, { kind: 'obstacle', index: obstacle.index }, `${surface.name}, ${words(obstacle.type)}`);
      }
    }
    for (const { facade, hidden } of layout.bars) {
      const label = words('facadeAt', { name: facade.name, value: facade.azimuth });
      mark(picture.bars.get(facade.id), { kind: 'facade', id: facade.id }, hidden ? `${label}, ${words('hidden')}` : label);
    }
    for (const { side, azimuth } of layout.spots) {
      mark(picture.spots.get(side), { kind: 'spot', side, azimuth }, `${words('addFacade')}: ${words(nameKey(azimuth))}, ${azimuth}°`);
    }
    if (this._chosen?.kind === 'panel') this._slots(this._chosen);
    // Keeps the page still under a finger that drags. `touch-action` would do
    // the same, but browsers ignore it on parts of an SVG.
    root.addEventListener(
      'touchstart',
      (event) => {
        const item = this._itemAt(event.target);
        // On what cannot be dragged a finger may still scroll the page.
        if (item && !FIXED.includes(item.kind)) event.preventDefault();
      },
      { passive: false },
    );
    // The browser follows a tap with a click of the mouse. By then the settings
    // may have scrolled under the finger, and a button would be pressed.
    root.addEventListener('touchend', (event) => {
      if (event.cancelable && this._itemAt(event.target)) event.preventDefault();
    });
    root.addEventListener('pointerdown', (event) => this._down(event));
    root.addEventListener('pointermove', (event) => this._moveTo(event));
    root.addEventListener('pointerup', (event) => this._up(event));
    root.addEventListener('pointercancel', () => {
      this._drag = null;
      this._render();
    });
    root.addEventListener('keydown', (event) => this._key(event));
    // A screen reader activates without a pointer.
    root.addEventListener('click', (event) => {
      if (event.detail === 0) this._tap(this._itemAt(event.target), true);
    });
    return root;
  }

  _block(id) {
    return this._layout.blocks.find((b) => b.surface.id === id);
  }

  /** The block an item belongs to, or the bar it is; nothing when it is gone. */
  _find(item) {
    if (item.kind === 'facade') return this._layout.bars.find((b) => b.facade.id === item.id);
    if (item.kind === 'spot') return this._layout.spots.find((s) => s.side === item.side && s.azimuth === item.azimuth);
    if (item.kind === 'obstacle') {
      return this._layout.blocks.find((b) => b.obstacles.some((o) => o.index === item.index));
    }
    const block = this._block(item.surface);
    if (item.kind === 'panel' && !block?.places.has(item.label)) return undefined;
    return block;
  }

  /**
   * Free places of the surface and one row and column around it, on a layer
   * above everything. The panels themselves must not be moved in the document
   * while a finger is on them: that would end the touch.
   */
  _slots({ surface }) {
    const block = this._block(surface);
    this._layer?.remove();
    this._layer = svg('g', { transform: `translate(${block.x} ${block.y})` });
    const taken = new Set([...block.places.values()].map(String));
    const { first, count } = block;
    for (let row = first.row - 1; row <= first.row + count.rows; row++) {
      for (let column = first.column - 1; column <= first.column + count.columns; column++) {
        if (taken.has(String([row, column]))) continue;
        const { x, y, w, h } = block.rect(block.toGrid(row, column));
        const slot = svg('rect', { class: 'slot', x, y, width: w, height: h, rx: 3 });
        slot.dataset.slot = JSON.stringify([row, column]);
        this._layer.append(slot);
      }
    }
    this._picture.root.append(this._layer);
    this._picture.root.classList.add('placing');
    this._picture.blocks.get(surface).classList.add('placing');
  }

  // --- Pointer -----------------------------------------------------------

  _itemAt(target) {
    const slot = target.closest?.('[data-slot]');
    if (slot) return { kind: 'slot', place: JSON.parse(slot.dataset.slot) };
    const item = target.closest?.('[data-focus]')?.dataset.focus;
    return item ? JSON.parse(item) : null;
  }

  _point(event) {
    const matrix = this._picture.root.getScreenCTM().inverse();
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    return { x, y };
  }

  _down(event) {
    if (event.button || this._drag) return;
    const item = this._itemAt(event.target);
    // Kept from the first touch: a fast pointer has left it at the next event.
    const element = event.target.closest?.('[data-focus]');
    // From here on, so that letting go outside of the picture is noticed.
    if (item) this._picture.root.setPointerCapture(event.pointerId);
    this._drag = { item, original: element, from: this._point(event), client: [event.clientX, event.clientY], id: event.pointerId };
  }

  _moveTo(event) {
    const drag = this._drag;
    if (!drag || drag.id !== event.pointerId) return;
    if (!event.buttons) {
      // The button was let go where nobody told us.
      this._drag = null;
      if (drag.element) this._render();
      return;
    }
    if (!drag.item || drag.item.kind === 'slot') return;
    if (!drag.element) {
      const far = Math.hypot(event.clientX - drag.client[0], event.clientY - drag.client[1]);
      if (far < DRAG_FROM) return;
      if (FIXED.includes(drag.item.kind)) return void (drag.item = null);
      const { x, y, surface } = this._find(drag.item);
      if (drag.item.kind === 'panel') this._slots(drag.item);
      const original =
        drag.item.kind === 'surface'
          ? this._picture.blocks.get(surface.id)
          : drag.original;
      drag.element = original.cloneNode(true);
      drag.element.classList.add('dragged');
      drag.base = [x, y];
      original.classList.add('origin');
      this._picture.root.append(drag.element);
    }
    const at = this._point(event);
    drag.by = { x: at.x - drag.from.x, y: at.y - drag.from.y };
    drag.element.setAttribute('transform', `translate(${drag.base[0] + drag.by.x} ${drag.base[1] + drag.by.y})`);
  }

  _up(event) {
    const drag = this._drag;
    if (!drag || drag.id !== event.pointerId) return;
    this._drag = null;
    if (!drag.element) return void this._tap(drag.item);
    // Let go outside of the picture: a change of mind. A surface may well be
    // meant to go there, the picture grows with it.
    const { left, right, top, bottom } = this._picture.root.getBoundingClientRect();
    const outside = event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
    if (outside && drag.item.kind !== 'surface') return void this._render();
    this._drop(drag.item, drag.by);
  }

  _drop(item, by) {
    const block = this._find(item);
    this._chosen = item.kind === 'panel' ? null : item;
    if (item.kind === 'surface') {
      return void this._shift(block, by.x / STEP.x, by.y / STEP.y);
    }
    const { origin, pitch, count } = block;
    const [across, down] = block.side % 2 ? [count.rows, count.columns] : [count.columns, count.rows];
    if (item.kind === 'panel') {
      const cell = block.cells.find((c) => c.label === item.label);
      const x = Math.floor((cell.x + cell.w / 2 + by.x - origin.x) / pitch.x);
      const y = Math.floor((cell.y + cell.h / 2 + by.y - origin.y) / pitch.y);
      return void this._place(item, block, block.fromGrid(clamp(x, -1, across), clamp(y, -1, down)));
    }
    const o = block.obstacles.find((k) => k.index === item.index);
    this._stand(item, block, half((o.x + by.x - origin.x) / pitch.x), half((o.y + by.y - origin.y) / pitch.y));
  }

  _shift(block, x, y) {
    const move = [half(block.move[0] + x), half(block.move[1] + y)];
    this._arrange(withSurface(this._shown, block.surface, { move }));
  }

  _place(item, block, place) {
    this._arrange(withPanel(this._shown, block.surface, item.label, place));
  }

  /** Put an obstacle at a place of the picture, in panels. */
  _stand(item, block, x, y) {
    const { width, height } = this._shown.obstacles[item.index];
    const { count } = block;
    const [across, down] = block.side % 2 ? [count.rows, count.columns] : [count.columns, count.rows];
    const [row, column] = block.fromGrid(clamp(x, -1, across), clamp(y, -1, down), height, width);
    this._arrange(withObstacle(this._shown, item.index, { row, column }));
  }

  // --- Tapping and keys --------------------------------------------------

  /** `keys` when it was not a pointer: then the focus follows. */
  _tap(item, keys = false) {
    const chosen = this._chosen;
    if (chosen?.kind === 'panel') {
      const block = this._block(chosen.surface);
      const place =
        item?.kind === 'slot' ? item.place
        : item?.kind === 'panel' && item.surface === chosen.surface && item.label !== chosen.label
          ? block.places.get(item.label)
          : null;
      if (place) {
        this._chosen = null;
        return void this._place(chosen, block, place);
      }
    }
    this._chosen = JSON.stringify(item) === JSON.stringify(chosen) ? null : item;
    this._render();
    if (!FIXED.includes(this._chosen?.kind)) return;
    // The form of Home Assistant gets its height only when it is drawn.
    setTimeout(() => this._panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 100);
    // The settings are a long way from the bar for somebody who tabs there.
    if (keys) this._panel.querySelector('h3').focus({ preventScroll: true });
  }

  _key(event) {
    const item = this._itemAt(event.target);
    if (!item) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      return void this._tap(item, true);
    }
    const arrow = ARROWS[event.key];
    // Only what was chosen moves; otherwise the keys keep scrolling the page.
    if (!arrow || FIXED.includes(item.kind) || JSON.stringify(item) !== JSON.stringify(this._chosen)) return;
    event.preventDefault();
    const block = this._find(item);
    if (item.kind === 'surface') return void this._shift(block, arrow[0] / 2, arrow[1] / 2);
    if (item.kind === 'panel') {
      const { x, y } = block.toGrid(...block.places.get(item.label));
      return void this._place(item, block, block.fromGrid(x + arrow[0], y + arrow[1]));
    }
    const o = this._shown.obstacles[item.index];
    const { x, y } = block.toGrid(o.row, o.column, o.height, o.width);
    this._stand(item, block, x + arrow[0] / 2, y + arrow[1] / 2);
  }

  // --- Settings of what is chosen ----------------------------------------

  _button(name, onclick) {
    return html('button', { type: 'button', textContent: this._words(name), onclick });
  }

  /**
   * The form of the chosen item. It is built when something else is chosen
   * and only gets new values after that: a rebuilt field loses the cursor
   * after the first digit.
   */
  _renderPanel() {
    const chosen = this._chosen ?? null;
    const open = JSON.stringify(chosen);
    if (this._open !== open) {
      this._open = open;
      this._chosenForm = null;
      this._fill = null;
      this._panel.replaceChildren(...(
        chosen?.kind === 'surface' ? this._surfacePanel(this._find(chosen).surface)
        : chosen?.kind === 'obstacle' ? this._obstaclePanel(chosen.index, this._find(chosen).surface)
        : chosen?.kind === 'facade' ? this._facadePanel(this._find(chosen).facade)
        : chosen?.kind === 'spot' ? this._facadePanel(null, chosen.azimuth)
        : []
      ));
    }
    this._fill?.();
  }

  _surfacePanel(surface) {
    const before = settingsOf(this._shown, surface);
    const flags = ['mirror', 'from_ridge', 'column_first', 'upright'];
    const form = (this._chosenForm = this._form(
      [
        { name: 'columns', selector: { number: { min: 1, max: 40, step: 1, mode: 'box' } } },
        ...flags.map((name) => ({ name, selector: { boolean: {} } })),
      ],
      (value) => this._arrange(withSettings(this._shown, surface, value, before)),
    ));
    this._fill = () => {
      const now = settingsOf(this._shown, surface);
      form.data = { columns: now.columns, ...Object.fromEntries(flags.map((name) => [name, Boolean(now[name])])) };
    };
    return [
      html('h3', { textContent: surface.name }),
      ...(surface.panels.length ? [form] : []),
      html('div', { className: 'buttons' }, this._button('reset', () => {
        this._open = null;
        this._arrange(withoutSurface(this._shown, surface));
      })),
    ];
  }

  _obstaclePanel(index, surface) {
    const title = html('h3');
    const number = { number: { min: 0.5, max: 20, step: 0.5, mode: 'box' } };
    const options = KINDS.map((value) => ({ value, label: this._words(value) }));
    const form = (this._chosenForm = this._form(
      [
        { name: 'type', required: true, selector: { select: { mode: 'dropdown', options } } },
        { name: 'width', selector: number },
        { name: 'height', selector: number },
      ],
      ({ type, width, height }) => {
        // While a number is being typed the field may be empty.
        if (type && width > 0 && height > 0) this._arrange(withObstacle(this._shown, index, { type, width, height }));
      },
    ));
    this._fill = () => {
      const { type, width, height } = this._shown.obstacles[index];
      title.textContent = `${surface.name}, ${this._words(type)}`;
      form.data = { type, width, height };
    };
    return [
      title,
      form,
      html('div', { className: 'buttons' }, this._button('remove', () => {
        this._chosen = null;
        this._arrange(withoutObstacle(this._shown, index));
      })),
    ];
  }

  /**
   * A facade, or a new one that faces `azimuth`. Whether it is in the picture
   * belongs to the arrangement and is saved with it. What it is belongs to the
   * integration: that is sent when the button is pressed, and holds at once.
   */
  _facadePanel(facade, azimuth) {
    const words = this._words;
    const { facades } = this._plant;
    const shown = facade && this._form([{ name: 'shown', selector: { boolean: {} } }], (value) =>
      this._arrange(withFacade(this._shown, facade, value.shown)));
    const title = html('h3', { tabIndex: -1, textContent: facade?.name ?? words('addFacade') });
    const fillShown = () => {
      if (shown) shown.data = { shown: !isHidden(this._shown, facade) };
    };
    this._fill = fillShown;
    if (!this._mayAdd) return [title, shown];

    const note = html('p', { attributes: { role: 'status' }, textContent: this._said ?? '' });
    this._said = null;
    let values = facade
      ? { name: facade.name, azimuth: facade.azimuth, tilt: facade.tilt }
      : { name: nameFor(azimuth, facades, words), azimuth, tilt: 90 };
    const angle = (max) => ({ number: { min: 0, max, step: 'any', mode: 'box' } });
    const form = (this._chosenForm = this._form(
      [
        { name: 'name', required: true, selector: { text: {} } },
        { name: 'azimuth', required: true, selector: angle(360) },
        { name: 'tilt', required: true, selector: angle(90) },
      ],
      (value) => {
        values = value;
        form.data = value;
      },
    ));
    this._fill = () => {
      fillShown();
      form.data = values;
    };
    const known = new Set(facades.map((f) => f.id));
    const save = () => {
      const wanted = { name: values.name?.trim(), azimuth: values.azimuth, tilt: values.tilt };
      if (form.reportValidity?.() === false) return;
      if (!wanted.name || !Number.isFinite(wanted.azimuth) || !Number.isFinite(wanted.tilt)) {
        tell(note, words('facadeIncomplete'));
        return;
      }
      const isIt = (f) => (facade ? f.id === facade.id : !known.has(f.id)) && Object.entries(wanted).every(([key, v]) => f[key] === v);
      this._change(note, {
        send: () => saveFacade(this._hass, this._plant.entry_id, wanted, facade?.id, words),
        done: (plant) => {
          const found = plant.facades.find(isIt);
          return found && { kind: 'facade', id: found.id };
        },
        said: facade ? 'facadeChanged' : 'facadeAdded',
      });
    };
    const remove = () => this._change(note, {
      send: () => removeFacade(this._hass, this._plant.entry_id, facade.id, words),
      done: (plant) => (plant.facades.some((f) => f.id === facade.id) ? undefined : null),
    });
    return [
      title,
      ...(shown ? [shown] : []),
      form,
      html('p', { textContent: words('facadeEverywhere') }),
      html('div', { className: 'buttons' },
        button({ text: words(facade ? 'changeFacade' : 'addFacade'), className: 'main', run: save }),
        facade ? button({ text: words('removeFacade'), sure: words('removeFacadeSure'), run: remove }) : null),
      note,
    ];
  }

  /**
   * Change the plant itself: `send` the change and wait for the plant that has
   * it. `done` returns what is chosen then, undefined while it is not there.
   */
  async _change(note, { send, done, said }) {
    if (this._working) return;
    const words = this._words;
    const chosen = JSON.stringify(this._chosen);
    const { side } = this._find(this._chosen);
    const buttons = this._panel.querySelectorAll('button');
    const work = (on) => {
      this._working = on;
      for (const b of buttons) b.disabled = on;
    };
    work(true);
    note.textContent = words('facadeWorking');
    try {
      await send();
      const plant = await plantWhen(this._hass, this._plant.entry_id, (p) => done(p) !== undefined);
      work(false);
      // Cards read it again in either case, now or when it is there.
      tellChanged();
      if (!plant) {
        tell(note, words('facadeSlow'));
        return;
      }
      this._plant = plant;
      this._drag = null;
      // Somebody may have gone on to something else meanwhile.
      const stayed = JSON.stringify(this._chosen) === chosen;
      if (stayed) {
        this._chosen = done(plant);
        this._said = said && words(said);
        this._open = null;
      }
      this._render();
      // The button is gone. What took its place is the bar, or the free side.
      if (stayed) {
        const { bars, spots } = this._picture;
        (this._chosen ? bars.get(this._chosen.id) : spots.get(side))?.focus({ preventScroll: true });
      }
    } catch (error) {
      work(false);
      tell(note, words('facadeFailed', { value: error.message }));
    }
  }

  /** Adding obstacles, to the chosen surface or the one with most panels. */
  _buttons() {
    const block = (this._chosen && !FIXED.includes(this._chosen.kind) && this._find(this._chosen))
      || this._layout.blocks.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
    const rows = [
      html('div', { className: 'buttons' },
        html('span', { textContent: this._words('add', { surface: block.surface.name }) }),
        ...KINDS.map((type) => this._button(type, () => {
          this._chosen = { kind: 'obstacle', index: this._shown.obstacles?.length ?? 0 };
          this._arrange(withNewObstacle(this._shown, block, type));
        })),
      ),
    ];
    const whole = this._house || this.arrangeOnly;
    if (isArranged(whole ? this._config : { ...this._config, rotate: undefined })) {
      rows.push(html('div', { className: 'buttons' }, this._button(this._house ? 'resetToHouse' : 'resetAll', () => {
        this._chosen = null;
        this._save(whole ? withoutArrangement(this._config) : withoutLayout(this._config));
      })));
    }
    return rows;
  }
}

if (globalThis.customElements && !globalThis.customElements.get(EDITOR_TAG)) {
  globalThis.customElements.define(EDITOR_TAG, BrightSideCardEditor);
}
