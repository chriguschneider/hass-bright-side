// The page of Bright Side in the sidebar (ADR-0012). Home Assistant loads this
// module when somebody opens it, and not before.
//
// The card is on it in every tab, visible on the first one: it reads the plant
// and the day, and its pop-ups explain a panel wherever it is tapped. The tabs
// are drawn from what it knows, so the page asks for nothing twice.

import { CARD_TAG } from './bright-side-card.js';
import { ask } from './day.js';
import { clockIn, languageOf, numberIn } from './format.js';
import { ArrangeTab } from './page-arrange.js';
import { ForecastTab } from './page-forecast.js';
import { PanelsTab } from './page-panels.js';
import { PAGE_STYLE } from './page-style.js';
import { ShadeTab } from './page-shade.js';
import { pageTextFor } from './page-text.js';
import { TodayTab } from './page-today.js';
import { html, svg } from './picture.js';

export const PAGE_TAG = 'bright-side-page';

const REFRESH = 5 * 60_000;
const MENU = 'M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z';
const TABS = { today: TodayTab, panels: PanelsTab, forecast: ForecastTab, shade: ShadeTab, arrange: ArrangeTab };
const NAMES = { today: 'tabToday', panels: 'tabPanels', forecast: 'tabForecast', shade: 'tabShade', arrange: 'tabArrange' };

/** What an address below the page means: { tab, plantId }. */
export function placeOf(path, admin) {
  const [tab, plantId] = String(path ?? '').split('/').filter(Boolean);
  const known = Object.hasOwn(TABS, tab ?? '') && (tab !== 'arrange' || admin);
  return { tab: known ? tab : 'today', plantId: plantId ? decodeURIComponent(plantId) : null };
}

const Base = globalThis.HTMLElement ?? class {};

export class BrightSidePage extends Base {
  tabs = new Map();
  number = (value, digits) => numberIn(this.hass, value, digits);
  clock = (time) => clockIn(this.hass, time);
  /** A link inside Home Assistant that does not load everything anew. */
  go = (path, textContent, focus) => {
    const link = html('a', { href: path, textContent });
    if (focus) link.dataset.focus = focus;
    link.addEventListener('click', (event) => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      this.navigate(path);
    });
    return link;
  };

  // --- What Home Assistant sets ---------------------------------------------

  set hass(hass) {
    const before = this._hass;
    this._hass = hass;
    if (before && languageOf(before) !== languageOf(hass)) this.build();
    if (this.card) this.card.hass = hass;
    if (!before) this.start();
  }

  get hass() {
    return this._hass;
  }

  set route(route) {
    this._route = route;
    this.start();
  }

  set narrow(narrow) {
    this._narrow = narrow;
    this.showMenu();
  }

  set panel(_) {}

  get admin() {
    return Boolean(this._hass.user?.is_admin);
  }

  get insight() {
    return this.card.insight;
  }

  navigate(path) {
    history.pushState(null, '', path);
    window.dispatchEvent(new CustomEvent('location-changed', { detail: { replace: false } }));
  }

  connectedCallback() {
    this.timer = setInterval(() => this.refresh(), REFRESH);
    // Home Assistant builds the page first and shows it then.
    requestAnimationFrame(() => this.showCurrent());
    if (this._hass) this.refresh();
  }

  disconnectedCallback() {
    clearInterval(this.timer);
  }

  // --- Building ---------------------------------------------------------------

  start() {
    if (!this._hass || !this._route) return;
    const { tab, plantId } = placeOf(this._route.path, this.admin);
    if (!this.card || plantId !== this.plantId) {
      this.plantId = plantId;
      this.build();
      this.refresh();
    }
    if (tab !== this.tab) {
      this.tab = tab;
      this.showTabs();
      this.update();
    }
  }

  build() {
    const words = (this.words = pageTextFor(languageOf(this._hass)));
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    this.tabs.clear();
    this.menu = html('button', { type: 'button', className: 'menu', attributes: { 'aria-label': words('menu') } },
      svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: MENU })));
    this.menu.addEventListener('click', () =>
      this.dispatchEvent(new CustomEvent('hass-toggle-menu', { bubbles: true, composed: true })));
    this.nav = html('nav', { attributes: { 'aria-label': words('tabs') } });
    this.picker = html('select', { hidden: true, attributes: { 'aria-label': words('plant') } });
    this.picker.addEventListener('change', () => this.navigate(this.address(this.tab, this.picker.value)));
    this.card = Object.assign(document.createElement(CARD_TAG), { plantId: this.plantId });
    this.card.setConfig({ look: 'bubble' });
    this.card.addEventListener('bright-side-update', () => this.update());
    this.place = html('div', { className: 'card' }, this.card);
    this.content = html('div', { className: 'content' });
    this.main = html('main', {}, this.place, this.content);
    root.replaceChildren(
      html('style', { textContent: PAGE_STYLE }),
      html('div', { className: 'top' }, this.menu, this.nav, this.picker), this.main);
    this.card.hass = this._hass;
    this.showMenu();
    this.showTabs();
  }

  /** The menu is always there where the sidebar is not. */
  showMenu() {
    if (this.menu) this.menu.hidden = !(this._narrow || this._hass?.dockedSidebar === 'always_hidden');
  }

  address(tab, plantId = this.plantId) {
    const root = this._route?.prefix ?? '/bright-side';
    return `${root}/${tab}${plantId ? `/${encodeURIComponent(plantId)}` : ''}`;
  }

  showTabs() {
    if (!this.nav) return;
    const links = Object.keys(TABS).filter((tab) => tab !== 'arrange' || this.admin).map((tab) => {
      const link = this.go(this.address(tab), this.words(NAMES[tab]), tab);
      if (tab === this.tab) link.setAttribute('aria-current', 'page');
      return link;
    });
    const focus = this.shadowRoot.activeElement?.dataset?.focus;
    this.nav.replaceChildren(...links);
    links.find((l) => l.dataset.focus === focus)?.focus({ preventScroll: true });
    this.showCurrent();
    this.main.className = this.tab === 'today' ? 'with-card' : '';
    this.place.classList.toggle('parked', this.tab !== 'today');
    this.content.replaceChildren();
  }

  /** On a phone the tabs are wider than the screen. */
  showCurrent() {
    this.nav?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  // --- Values -----------------------------------------------------------------

  /** What the card does not know: the inputs, the plants and the hit rate. */
  async refresh() {
    if (!this._hass || this.asking) return;
    this.asking = true;
    const { plantId } = this;
    try {
      const [info, score] = await Promise.all([ask(this._hass, 'page', plantId), ask(this._hass, 'score', plantId)]);
      if (plantId !== this.plantId) return;
      Object.assign(this, { info, score });
      this.showPlants(info.plants);
    } catch (error) {
      // The card says what is wrong; the tabs leave out what nobody told them.
      console.warn(`${PAGE_TAG}: no answer`, error);
    } finally {
      this.asking = false;
    }
    if (plantId !== this.plantId) return void this.refresh();
    this.update();
  }

  showPlants(plants) {
    this.picker.hidden = plants.length < 2;
    if (this.picker.hidden) return;
    this.picker.replaceChildren(...plants.map((p) => html('option', { value: p.entry_id, textContent: p.title })));
    this.picker.value = this.plantId ?? plants[0].entry_id;
  }

  update() {
    const ready = this.card?.insight;
    // Without a plant the card explains why, so it has to be seen.
    this.place?.classList.toggle('parked', this.tab !== 'today' && Boolean(ready));
    if (!ready || !this.tab) return;
    this.classList.toggle('dark', Boolean(ready.dark));
    if (!this.tabs.has(this.tab)) this.tabs.set(this.tab, new TABS[this.tab](this));
    const tab = this.tabs.get(this.tab);
    if (tab.root.parentNode !== this.content) this.content.replaceChildren(tab.root);
    tab.update();
  }
}

// The module of an older version may still be there after an update.
if (globalThis.customElements && !globalThis.customElements.get(PAGE_TAG)) {
  globalThis.customElements.define(PAGE_TAG, BrightSidePage);
}
