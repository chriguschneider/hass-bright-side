// The page of Bright Side in the sidebar (ADR-0012). Home Assistant loads this
// module when somebody opens it, and not before.
//
// The card is on it in every tab, visible on the first one: it reads the plant
// and the day, and its pop-ups explain a panel wherever it is tapped. The tabs
// are drawn from what it knows, so the page asks for nothing twice.

import { CARD_TAG } from './bright-side-card.js';
import { PLANT_CHANGED } from './changes.js';
import { ask } from './day.js';
import { clockIn, languageOf, numberIn } from './format.js';
import { ForecastTab } from './page-forecast.js';
import { icon, logo, mark } from './page-icons.js';
import { PanelsTab } from './page-panels.js';
import { button, empty, keep, SETTINGS } from './page-parts.js';
import { SetupTab } from './page-setup.js';
import { PAGE_STYLE } from './page-style.js';
import { ShadeTab } from './page-shade.js';
import { pageTextFor } from './page-text.js';
import { TodayTab } from './page-today.js';
import { html } from './picture.js';

export const PAGE_TAG = 'bright-side-page';

const REFRESH = 5 * 60_000;
// Pixels below which there is one column, and below which the tabs do not fit
// beside the name in every language.
const ONE_COLUMN = 760;
const TABS_FIT = 860;
const TABS = { today: TodayTab, panels: PanelsTab, forecast: ForecastTab, shade: ShadeTab, setup: SetupTab };
const NAMES = { today: 'tabToday', panels: 'tabPanels', forecast: 'tabForecast', shade: 'tabShade', setup: 'tabSetup' };

/** What an address below the page means: { tab, plantId }. */
export function placeOf(path, admin) {
  const [tab, plantId] = String(path ?? '').split('/').filter(Boolean);
  const known = Object.hasOwn(TABS, tab ?? '') && (tab !== 'setup' || admin);
  return { tab: known ? tab : 'today', plantId: plantId ? decodeURIComponent(plantId) : null };
}

const Base = globalThis.HTMLElement ?? class {};

export class BrightSidePage extends Base {
  tabs = new Map();
  // One column, as on a phone.
  small = false;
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
    // The states stay as they were; only this says that they are old.
    else if (before.connected !== hass.connected) this.update();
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
    this.fit();
  }

  set panel(_) {}

  get admin() {
    return Boolean(this._hass.user?.is_admin);
  }

  get offline() {
    return this._hass.connected === false;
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
    window.addEventListener(PLANT_CHANGED, this.refresh);
    this.size = new ResizeObserver(() => this.fit());
    this.size.observe(this);
    if (this._hass) this.refresh();
  }

  disconnectedCallback() {
    clearInterval(this.timer);
    window.removeEventListener(PLANT_CHANGED, this.refresh);
    this.size.disconnect();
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
      const moved = Boolean(this.tab);
      this.tab = tab;
      this.showTabs();
      this.update();
      // A new tab begins at its top, however far down the last one was.
      if (moved) this.scrollIntoView({ block: 'start' });
    }
  }

  build() {
    const words = (this.words = pageTextFor(languageOf(this._hass)));
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    this.tabs.clear();
    this.menu = html('button', { type: 'button', className: 'menu', attributes: { 'aria-label': words('menu') } }, icon('menu'));
    this.menu.addEventListener('click', () =>
      this.dispatchEvent(new CustomEvent('hass-toggle-menu', { bubbles: true, composed: true })));
    this.nav = html('nav', { attributes: { 'aria-label': words('tabs') } });
    this.picker = html('select', { hidden: true, attributes: { 'aria-label': words('plant') } });
    this.picker.addEventListener('change', () => this.navigate(this.address(this.tab, this.picker.value)));
    this.card = Object.assign(document.createElement(CARD_TAG), { plantId: this.plantId, quiet: true });
    this.card.setConfig({ look: 'bubble' });
    this.card.addEventListener('bright-side-update', () => this.update());
    this.before = html('div', { className: 'before' });
    this.place = html('div', { className: 'card parked' }, this.card);
    this.content = html('div', { className: 'content' });
    this.wait = html('div', { className: 'wait', attributes: { role: 'status' } });
    this.notice = html('div', { className: 'notice', attributes: { role: 'status' } });
    this.main = html('main', {}, this.before, this.place, this.content);
    this.top = html('header', {}, this.menu,
      html('div', { className: 'name' }, logo(), html('h1', { textContent: 'Bright Side' })), this.nav, this.picker);
    root.replaceChildren(html('style', { textContent: PAGE_STYLE }), this.top, this.notice, this.main);
    this.below = false;
    this.card.hass = this._hass;
    this.showMenu();
    this.fit();
    this.showTabs();
  }

  /** The menu is always there where the sidebar is not. */
  showMenu() {
    if (this.menu) this.menu.hidden = !(this._narrow || this._hass?.dockedSidebar === 'always_hidden');
  }

  /**
   * One column or two, and the tabs in the header or at the bottom. By the
   * width of the page: the sidebar may take a third of the window.
   */
  fit() {
    if (!this.nav) return;
    const width = this.clientWidth;
    const small = width > 0 && width < ONE_COLUMN;
    const below = Boolean(this._narrow) || (width > 0 && width < TABS_FIT);
    this.classList.toggle('small', small);
    if (below !== this.below) {
      this.below = below;
      this.classList.toggle('below', below);
      if (below) this.main.after(this.nav);
      else this.picker.before(this.nav);
    }
    if (small === this.small) return;
    this.small = small;
    this.update();
  }

  address(tab, plantId = this.plantId) {
    const root = this._route?.prefix ?? '/bright-side';
    return `${root}/${tab}${plantId ? `/${encodeURIComponent(plantId)}` : ''}`;
  }

  showTabs() {
    if (!this.nav) return;
    const links = Object.keys(TABS).filter((tab) => tab !== 'setup' || this.admin).map((tab) => {
      const link = this.go(this.address(tab), '', tab);
      link.append(html('i', {}, icon(tab)), html('span', { textContent: this.words(NAMES[tab]) }));
      if (tab === this.tab) link.setAttribute('aria-current', 'page');
      return link;
    });
    const focus = this.shadowRoot.activeElement?.dataset?.focus;
    this.nav.replaceChildren(...links);
    links.find((l) => l.dataset.focus === focus)?.focus({ preventScroll: true });
  }

  // --- Values -----------------------------------------------------------------

  /** What the card does not know: the inputs, the plants and the hit rate. */
  refresh = async () => {
    if (!this._hass) return;
    // Somebody changed the plant meanwhile: the answer on its way may be old.
    if (this.asking) return void (this.again = true);
    this.asking = true;
    this.again = false;
    const { plantId } = this;
    try {
      const [info, score] = await Promise.all([ask(this._hass, 'page', plantId), ask(this._hass, 'score', plantId)]);
      if (plantId === this.plantId) {
        Object.assign(this, { info, score });
        this.showPlants(info.plants);
      }
    } catch (error) {
      // The card says what is wrong; the tabs leave out what nobody told them.
      console.warn(`${PAGE_TAG}: no answer`, error);
    } finally {
      this.asking = false;
    }
    if (this.again || plantId !== this.plantId) return void this.refresh();
    this.update();
  };

  showPlants(plants) {
    this.picker.hidden = plants.length < 2;
    if (this.picker.hidden) return;
    keep(this.picker, plants, () => plants.map((p) => html('option', { value: p.entry_id, textContent: p.title })));
    this.picker.value = this.plantId ?? plants[0].entry_id;
  }

  update() {
    if (!this.card || !this.tab) return;
    const { insight, trouble, stale } = this.card;
    // In every tab, as the card is seen in one only.
    keep(this.notice, stale, () => !stale ? [] : [html('section', { className: 'status hint' }, mark('hint'),
      html('p', { textContent: this.words(stale) }),
      html('div', { className: 'buttons' }, button({ text: this.words('reload'), className: 'main', run: () => this.card.freshenNow() })))]);
    this.classList.toggle('dark', Boolean(insight ? insight.dark : this._hass.themes?.darkMode));
    const today = this.tab === 'today' && Boolean(insight);
    this.main.classList.toggle('with-card', today);
    this.place.classList.toggle('parked', !today);
    if (!insight) return void this.showTrouble(trouble);
    if (!this.tabs.has(this.tab)) this.tabs.set(this.tab, new TABS[this.tab](this));
    const tab = this.tabs.get(this.tab);
    this.show(tab.before ?? [], tab.root);
    tab.update();
  }

  /** Without a house the page says why, in every tab, and where to change it. */
  showTrouble(trouble) {
    const { words, admin } = this;
    const text = trouble === 'noSurface' ? words(admin ? 'noSurfaceYet' : 'noSurfaceAsk') : words(trouble ?? 'loading');
    this.wait.classList.toggle('loading', !trouble || trouble === 'loading');
    keep(this.wait, [text, admin], () => [empty(text,
      admin && ['missing', 'noSurface'].includes(trouble) ? this.go(SETTINGS, words('openSettings'), 'settings') : null)]);
    this.show([], this.wait);
  }

  show(before, root) {
    if (root.parentNode === this.content) return;
    this.before.replaceChildren(...before);
    this.content.replaceChildren(root);
  }
}

// The module of an older version may still be there after an update.
if (globalThis.customElements && !globalThis.customElements.get(PAGE_TAG)) {
  globalThis.customElements.define(PAGE_TAG, BrightSidePage);
}
