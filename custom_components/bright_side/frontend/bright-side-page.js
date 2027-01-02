// The page of Bright Side in the sidebar (ADR-0012). Home Assistant loads this
// module when somebody opens it, and not before.
//
// The card is on it in every tab, visible on the first one: it reads the plant
// and the day, and its pop-ups explain a panel wherever it is tapped. The tabs
// are drawn from what it knows, so the page asks for nothing twice.

import { CARD_TAG } from './bright-side-card.js';
import { PLANT_CHANGED, reasonOf } from './changes.js';
import { ask, within } from './day.js';
import { clockIn, languageOf, numberIn } from './format.js';
import { freshenNow, LOADED } from './fresh.js';
import { icon, logo, mark } from './icons.js';
import { isPlain, neighbour, withdraw } from './look.js';
import { button, empty, failure, keep, SETTINGS, shapes } from './page-parts.js';
import { dateIn, loadEvening } from './page-day.js';
import { mayQuip, reviewOf } from './page-review.js';
import { AREAS, SetupTab } from './page-setup.js';
import { PAGE_STYLE } from './page-style.js';
import { SolarTab, VIEWS } from './page-solar.js';
import { STEP_NAMES, STEPS } from './page-steps.js';
import { pageTextFor } from './page-text.js';
import { KINDS } from './page-surfaces.js';
import { EnergyTab } from './page-energy.js';
import { hasEnergy } from './page-energy-model.js';
import { leftOverOf } from './page-today-model.js';
import { TodayTab } from './page-today.js';
import { WeatherTab } from './page-weather.js';
import { html } from './picture.js';

export const PAGE_TAG = 'bright-side-page';

// Methods of the card that an earlier beta did not have. A window that was open
// during an update can still hold the element of such a version, as an element is
// defined only once: every call to one of these has to do without it.
export const NEWER = ['setQuips', 'setWeak', 'highlight', 'showSurfaces', 'setListed', 'readPlant'];

const REFRESH = 5 * 60_000;
// The first tab says what flows right now.
const REFRESH_NOW = 60_000;
// After an answer that did not come, as right after a start of Home Assistant.
const AGAIN = 30_000;
// Pixels below which there is one column and the tabs are at the bottom, and
// below which their symbols do not fit beside the name in every language.
const ONE_COLUMN = 760;
const SYMBOLS_FIT = 940;
const TABS = { today: TodayTab, solar: SolarTab, energy: EnergyTab, weather: WeatherTab, setup: SetupTab };
const NAMES = { today: 'tabToday', solar: 'tabSolar', energy: 'tabEnergy', weather: 'tabWeather', setup: 'tabSetup' };
// What can stand after the name of a tab: the areas of the setup, the views of Solar.
const PARTS = { setup: { ...AREAS, start: true }, solar: VIEWS };
// Addresses from before Solar was one tab; people have bookmarks.
const FORMER = { panels: 'yield', forecast: 'forecast', shade: 'shade' };

// What an area of the setup lists, each with an address of its own behind that of the area.
const THINGS = { surfaces: KINDS };

/**
 * What an address below the page means: { tab, area, step, thing, plantId }; an
 * area is a part of the setup or a view of Solar, null for the view Solar begins
 * with; `start` is the setup step by step, with its step where one is named. A
 * thing is a kind and an ID ("roof/…", "roof/new"), undefined without one.
 */
export function placeOf(path, admin) {
  let [tab, ...rest] = String(path ?? '').split('/').filter(Boolean).map(decoded);
  if (Object.hasOwn(FORMER, tab ?? '')) [tab, rest] = ['solar', [FORMER[tab], ...rest]];
  const known = Object.hasOwn(TABS, tab ?? '') && (tab !== 'setup' || admin);
  // Also of a tab somebody may not open: its area is not the name of a plant.
  let area = Object.hasOwn(PARTS[tab] ?? {}, rest[0] ?? '') ? rest.shift() : null;
  let step = area === 'start' && STEP_NAMES.includes(rest[0]) ? rest.shift() : undefined;
  const kinds = area === 'start' ? [STEPS[step]?.kind] : THINGS[area];
  let thing = kinds?.includes(rest[0]) && rest[1] ? rest.splice(0, 2).join('/') : undefined;
  if (!known || (tab === 'solar' && area === 'yield')) [area, step, thing] = [null, undefined, undefined];
  return { tab: known ? tab : 'today', area, step, thing, plantId: rest[0] ?? null };
}

function decoded(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/**
 * Whether the element around the page keeps the edges of the phone free:
 * `ha-panel-custom` does from Home Assistant 2026.8 on, with a padding.
 */
export const isPadded = (around) => Boolean(around?.style.paddingTop);

const Base = globalThis.HTMLElement ?? class {};

export class BrightSidePage extends Base {
  tabs = new Map();
  // One column, as on a phone.
  small = false;
  // What is open in the setup or in Solar, and since when Home Assistant is out of reach.
  area = null;
  thing = undefined;
  step = undefined;
  lost = null;
  // How many entries "Needs you" has.
  count = 0;
  // Whether the short references are shown, here and in the pop-ups.
  quips = false;
  // Whether the plant has a facade, and with it the tab Weather.
  facades = false;
  // What `bright_side/energy` last answered, for the tab Energy and the setup:
  // undefined without an answer yet, null with an integration that has no such command.
  energy = undefined;
  // The day and the moment of that answer, and the one about today that is there
  // or on its way: { key, answer }.
  energyDay = null;
  energyAt = null;
  asking_today = null;
  // The day the energy left over was done with, by plant, for a browser that keeps nothing.
  done = new Map();
  // How often everything was read anew: what failed is asked for again then.
  round = 0;
  number = (value, digits) => numberIn(this.hass, value, digits);
  clock = (time) => clockIn(this.hass, time);
  /** A link inside Home Assistant that does not load everything anew. */
  go = (path, textContent, focus, className = '') => {
    const link = html('a', { href: path, textContent, className });
    if (focus) link.dataset.focus = focus;
    link.addEventListener('click', this.follow(path));
    return link;
  };
  /** What a click on such a link does; one for a new tab or window is left to the browser. */
  follow = (path) => (event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    this.navigate(path);
  };

  // --- What Home Assistant sets ---------------------------------------------

  set hass(hass) {
    const before = this._hass;
    this._hass = hass;
    if (hass.connected !== false) this.lost = null;
    else this.lost ??= Date.now();
    if (before && languageOf(before) !== languageOf(hass)) this.build();
    if (this.card) this.card.hass = hass;
    if (!before) this.start();
    // The states stay as they were; only this says that they are old.
    else if (before.connected !== hass.connected) this.update();
    // What a tab shows and the card does not watch.
    else if (this.tabs.get(this.tab)?.watches?.some((id) => before.states[id] !== hass.states[id])) this.update();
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

  get insight() {
    return this.card.insight;
  }

  get today() {
    return dateIn(Date.now(), this._hass.config?.time_zone);
  }

  /** The answer of `bright_side/energy` about the day it is, or null. */
  get energyToday() {
    return this.energy && this.energyDay === this.today ? this.energy : null;
  }

  /**
   * The answer about today, asked once for the first tab and for Energy; `anew`
   * asks again.
   */
  askToday(anew = false) {
    const key = `${this.plantId} ${this.today}`;
    if (!anew && this.asking_today?.key === key) return this.asking_today.answer;
    const answer = within(ask(this._hass, 'energy', this.plantId));
    this.asking_today = { key, answer };
    // What failed is asked again.
    answer.catch(() => {
      if (this.asking_today?.answer === answer) this.asking_today = null;
    });
    return answer;
  }

  /** What `bright_side/energy` answers from `start` to `end`. */
  askEnergy(start, end) {
    if (start === this.today && end === start) return this.askToday();
    return within(this._hass.callWS({
      type: 'bright_side/energy', start, end, ...(this.plantId ? { entry_id: this.plantId } : {}),
    }));
  }

  keepEnergy(answer, day) {
    Object.assign(this, { energy: answer, energyDay: day, energyAt: Date.now() });
  }

  /** Only what flows right now, while somebody looks at it. */
  renew = async () => {
    if (this.tab !== 'today' || this.asking || this.lost || !hasEnergy(this.energy?.set) || globalThis.document?.hidden) return;
    const { plantId, today } = this;
    try {
      const answer = await this.askToday(true);
      if (plantId !== this.plantId || !answer?.set) return;
      this.keepEnergy(answer, today);
      this.update();
    } catch {
      // What was there stays; the next full reading says what is wrong.
    }
  };

  /** What the browser knows the energy left over of a plant by. */
  doneKey() {
    return `bright-side-left-over-${this.insight?.plant?.entry_id ?? this.plantId ?? ''}`;
  }

  /** The energy that will be left over tomorrow and is worth saying, unless done with today. */
  leftOver() {
    const answer = this.energyToday;
    if (!answer) return null;
    const { today } = this;
    const found = leftOverOf(answer, { today, zone: this._hass.config?.time_zone });
    if (!found) return null;
    const key = this.doneKey();
    let kept = null;
    try {
      kept = globalThis.localStorage?.getItem(key);
    } catch {
      // A browser that allows no storage.
    }
    return kept === today || this.done.get(key) === today ? null : found;
  }

  /** "Done" until the next day, in this browser. */
  setDone() {
    const key = this.doneKey();
    this.done.set(key, this.today);
    try {
      globalThis.localStorage?.setItem(key, this.today);
    } catch {
      // Then until the page is loaded again.
    }
  }

  /** The plant, also one that has no roof yet; an element from before an update does not say then. */
  get plant() {
    return this.insight?.plant ?? this.card.readPlant?.() ?? null;
  }

  /** To Solar → Yield, with this panel chosen. */
  showPanel(key) {
    this.wanted = key;
    this.navigate(this.address('solar'));
  }

  /** A panel somebody set aside leaves the list at once, before the answer that says so. */
  leaveOut({ surface, label }) {
    const { info } = this;
    const needs = info?.needs?.filter((n) => n.surface !== surface.id || n.panel !== label);
    if (needs && needs.length < info.needs.length) this.info = { ...info, needs, compared: info.compared - 1 };
  }

  navigate(path) {
    history.pushState(null, '', path);
    window.dispatchEvent(new CustomEvent('location-changed', { detail: { replace: false } }));
  }

  connectedCallback() {
    this.classList.toggle('bare', !isPadded(this.parentElement));
    this.timer = setInterval(() => this.refresh(), REFRESH);
    this.quick = setInterval(() => this.renew(), REFRESH_NOW);
    window.addEventListener(PLANT_CHANGED, this.refresh);
    this.size = new ResizeObserver(() => this.fit());
    this.size.observe(this);
    if (!this._hass) return;
    this.refresh();
    // What arrived while the page was not there is drawn now.
    this.update();
  }

  disconnectedCallback() {
    clearInterval(this.timer);
    clearInterval(this.quick);
    clearTimeout(this.soon);
    window.removeEventListener(PLANT_CHANGED, this.refresh);
    this.size.disconnect();
    this.tabs.get(this.tab)?.leave?.();
    withdraw();
  }

  // --- Building ---------------------------------------------------------------

  start() {
    if (!this._hass || !this._route) return;
    const { tab, area, step, thing, plantId } = placeOf(this._route.path, this.admin);
    if (tab !== this.tab || area !== this.area || step !== this.step || thing !== this.thing || plantId !== this.plantId) withdraw();
    if (tab !== this.tab) this.tabs.get(this.tab)?.leave?.();
    if (!this.card || plantId !== this.plantId) {
      this.plantId = plantId;
      // Of another plant: its switch says nothing about this one.
      this.info = undefined;
      this.score = undefined;
      this.failed = null;
      this.evening = undefined;
      this.energy = undefined;
      this.asking_today = null;
      this.facades = false;
      this.build();
      this.refresh();
    }
    if (tab === this.tab && area === this.area && step === this.step && thing === this.thing) return;
    const moved = Boolean(this.tab);
    Object.assign(this, { tab, area, step, thing });
    this.showTabs();
    this.update();
    // A new tab begins at its top, however far down the last one was.
    if (moved) this.scrollIntoView({ block: 'start' });
  }

  build() {
    const words = (this.words = pageTextFor(languageOf(this._hass)));
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    for (const tab of this.tabs.values()) tab.leave?.();
    this.tabs.clear();
    this.menu = html('button', { type: 'button', className: 'menu', attributes: { 'aria-label': words('menu') } }, icon('menu'));
    this.menu.addEventListener('click', () =>
      this.dispatchEvent(new CustomEvent('hass-toggle-menu', { bubbles: true, composed: true })));
    this.nav = html('div', { className: 'tabs', attributes: { role: 'tablist', 'aria-label': words('tabs') } });
    this.nav.addEventListener('keydown', (event) => this.key(event));
    this.picker = html('select', { hidden: true, attributes: { 'aria-label': words('plant') } });
    // Another plant in the same view; the setup begins with its list.
    this.picker.addEventListener('change', () =>
      this.navigate(this.address(this.tab, this.picker.value, this.tab === 'solar' ? this.area : null)));
    this.card = Object.assign(document.createElement(CARD_TAG), { plantId: this.plantId, onPage: true });
    this.card.setConfig({ look: 'bubble' });
    // An older one draws every panel, as it did.
    const solar = this.address('solar');
    this.card.showSurfaces?.(solar, this.follow(solar));
    this.card.addEventListener('bright-side-update', () => this.update());
    this.card.addEventListener('bright-side-spot', (event) => this.tabs.get(this.tab)?.point?.(event.detail));
    this.before = html('div', { className: 'before' });
    this.place = html('div', { className: 'card parked' }, this.card);
    this.content = html('div', { className: 'content' });
    this.wait = html('div', { className: 'wait', attributes: { role: 'status' } });
    this.notice = html('div', { className: 'update', attributes: { role: 'status' } });
    this.main = html('main', { id: 'panel', attributes: { role: 'tabpanel' } }, this.before, this.place, this.content);
    this.top = html('header', {}, this.menu,
      html('div', { className: 'name' }, logo(), html('h1', { textContent: 'Bright Side' })), this.nav, this.picker);
    root.replaceChildren(html('style', { textContent: PAGE_STYLE }), this.top, this.notice, this.main);
    this.below = false;
    this.card.hass = this._hass;
    this.showMenu();
    this.showTabs();
    this.fit();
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
    const below = Boolean(this._narrow) || small;
    this.classList.toggle('small', small);
    this.classList.toggle('tight', width > 0 && width < SYMBOLS_FIT && !below);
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

  address(tab, plantId = this.plantId, area = null, thing = null) {
    const root = this._route?.prefix ?? '/bright-side';
    return [root, tab, area, thing, plantId && encodeURIComponent(plantId)].filter(Boolean).join('/');
  }

  /** The tabs; on the first one the number of entries under "Needs you". */
  showTabs() {
    if (!this.nav || !this.tab) return;
    const { words, count } = this;
    // The tab Energy is there with the first sensor for it; also while it is open and not answered yet.
    const energy = hasEnergy(this.energy?.set) || (this.tab === 'energy' && this.energy === undefined);
    const shown = (tab) => (tab !== 'setup' || this.admin) && (tab !== 'weather' || this.facades) && (tab !== 'energy' || energy);
    keep(this.nav, [this.tab, this.plantId, this.admin, count, this.facades, energy, this._route?.prefix], () =>
      Object.keys(TABS).filter(shown).map((tab) => {
        const name = words(NAMES[tab]);
        const link = this.go(this.address(tab), '', tab);
        const chosen = tab === this.tab;
        link.append(icon(tab), html('span', { textContent: name }));
        link.setAttribute('role', 'tab');
        link.setAttribute('aria-selected', String(chosen));
        link.setAttribute('aria-controls', 'panel');
        link.tabIndex = chosen ? 0 : -1;
        if (tab === 'today' && count) {
          link.append(html('b', { className: 'count', textContent: count, attributes: { 'aria-hidden': 'true' } }));
          link.setAttribute('aria-label', words('tabCount', { name, count }));
        }
        return link;
      }));
    this.main.setAttribute('aria-label', words(NAMES[this.tab]));
  }

  /** Arrow keys, Home and End go through the tabs and open them. */
  key(event) {
    if (!isPlain(event)) return;
    const links = [...this.nav.children];
    const next = neighbour(event.key, links, event.target.closest('[role=tab]'));
    if (next) next.focus();
    else if (event.key === ' ') event.target.click();
    else return;
    event.preventDefault();
    if (next) this.navigate(next.getAttribute('href'));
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
    clearTimeout(this.soon);
    const day = dateIn(Date.now(), this._hass.config?.time_zone);
    const [evening, energy, ...answers] = await Promise.allSettled([
      within(loadEvening(this._hass, plantId, day)),
      this.askToday(true),
      ...['page', 'score'].map((what) => within(ask(this._hass, what, plantId))),
    ]);
    this.asking = false;
    if (plantId === this.plantId) {
      const [info, score] = answers;
      const lost = answers.find((a) => a.reason)?.reason;
      // What was there stays; the tabs say what is missing, and why.
      if (info.value) this.info = info.value;
      // Apart from the others: an integration without it is no failure of the page.
      if (energy.value?.set) this.keepEnergy(energy.value, day);
      else if (energy.reason?.code === 'unknown_command') this.energy = null;
      if (score.value) this.score = score.value;
      // Without an answer there is no curve, and the page says nothing about it.
      if (evening.status === 'fulfilled') this.evening = { day, hours: evening.value };
      else if (this.evening?.day !== day) this.evening = { day, hours: null };
      this.failed = lost ? reasonOf(lost, this.words) : null;
      if (lost) console.warn(`${PAGE_TAG}: no answer`, lost);
      // A lost answer of `energy` alone is asked for again too: the setup waits for it.
      const energyLost = energy.reason && energy.reason.code !== 'unknown_command';
      if ((lost || energyLost) && this.isConnected) this.soon = setTimeout(this.refresh, AGAIN);
      if (info.value) this.showPlants(info.value.plants);
    }
    if (this.again || plantId !== this.plantId) return void this.refresh();
    this.round++;
    this.update();
  };

  showPlants(plants) {
    this.picker.hidden = plants.length < 2;
    if (this.picker.hidden) return;
    keep(this.picker, plants, () => plants.map((p) => html('option', { value: p.entry_id, textContent: p.title })));
    this.picker.value = this.plantId ?? plants[0].entry_id;
  }

  update() {
    // An answer may arrive after the page was left: a tab would start to ask again.
    if (!this.card || !this.tab || this.isConnected === false) return;
    const { insight, trouble } = this.card;
    const old = NEWER.some((name) => typeof this.card[name] !== 'function');
    const stale = this.card.stale ?? (old ? 'staleUpdated' : null);
    // In every tab, as the card is seen in one only.
    keep(this.notice, stale, () => !stale ? [] : [html('section', { className: 'status notice' }, mark('notice'),
      html('p', { textContent: this.words(stale) }),
      // An old card may not know yet what to load; the page does.
      html('div', { className: 'buttons' }, button({
        text: this.words('reload'), className: 'main', run: () => (old ? freshenNow(LOADED) : this.card.freshenNow()),
      })))]);
    this.classList.toggle('dark', Boolean(insight ? insight.dark : this._hass.themes?.darkMode));
    const today = this.tab === 'today' && Boolean(insight);
    this.main.classList.toggle('with-card', today);
    this.place.classList.toggle('parked', !today);
    this.review = insight && this.judge(insight);
    // Before the day is there the present alone would be judged.
    this.count = insight?.settled ? this.review.looks.length + (this.leftOver() ? 1 : 0) : 0;
    this.quips = Boolean(insight) && mayQuip(this.info, this.review, {
      settled: insight.settled, missing: !insight.day, offline: this.lost,
    });
    this.card.setQuips?.(this.quips);
    const listed = insight?.settled ? this.review.looks.map((look) => look.cell.key) : [];
    this.card.setWeak?.(listed);
    this.card.setListed?.(listed);
    if (insight) this.facades = Boolean(insight.plant?.facades?.length);
    this.showTabs();
    // The first roof is added here too, and there is no house to draw before.
    const empty = trouble === 'noSurface' && this.plant;
    // A new plant, opened from the sidebar, begins step by step.
    if (empty && this.admin && this._route && !String(this._route.path ?? '').split('/').some(Boolean)) {
      return void this.leaveFor(this.address('setup', this.plantId, 'start'));
    }
    const first = empty && this.tab === 'setup' && (this.area === 'surfaces' || this.area === 'start');
    if (!insight && !first) return void this.showTrouble(trouble);
    // A bookmark of Weather for a plant that has no facade (any more).
    if (this.tab === 'weather' && !this.facades) return void this.leaveFor(this.address('today'));
    // And one of Energy for a plant without a sensor for it.
    if (this.tab === 'energy' && this.energy !== undefined && !hasEnergy(this.energy?.set)) return void this.leaveFor(this.address('today'));
    // After midnight the curve is that of yesterday.
    if (this.evening && this.evening.day !== dateIn(Date.now(), this._hass.config?.time_zone) && !this.asking) this.refresh();
    if (!this.tabs.has(this.tab)) this.tabs.set(this.tab, new TABS[this.tab](this));
    const tab = this.tabs.get(this.tab);
    this.show(tab.before ?? [], tab.root);
    tab.update();
  }

  /** Another address in place of this one, without a step back to it. */
  leaveFor(path) {
    history.replaceState(history.state, '', path);
    window.dispatchEvent(new CustomEvent('location-changed', { detail: { replace: true } }));
  }

  /** Which panels need somebody: for the first tab, Yield and the number on the tab. */
  judge(insight) {
    return reviewOf(insight, this.info, this._hass.config ?? {});
  }

  /** Without a house the page says why, in every tab, and where to change it. */
  showTrouble(trouble) {
    const { words, admin } = this;
    const settings = (className) => this.go(SETTINGS, words('openSettings'), 'settings', className);
    keep(this.wait, [trouble, admin], () => {
      if (!trouble || trouble === 'loading') return [shapes(words, ['100%', '72px'], ['100%', '220px'], ['100%', '140px'])];
      if (trouble === 'noSurface') {
        if (!admin) return [empty(words('noSurfaceAsk'))];
        if (!this.plant) return [empty(words('noSurfaceYet'), this.go(SETTINGS, words('addRoof'), 'first', 'button main'))];
        const ways = html('div', { className: 'buttons' },
          this.go(this.address('setup', this.plantId, 'start'), words('stepByStep'), 'steps', 'button main'),
          this.go(this.address('setup', this.plantId, 'surfaces', 'roof/new'), words('myself'), 'first', 'button'));
        return [empty(words('noSurfaceSteps', { count: Object.keys(STEPS).length }), ways)];
      }
      return [html('section', { className: 'box' },
        failure(words, { what: words('notShown'), why: words(trouble), retry: () => Promise.all([this.card.retry(), this.refresh()]) }),
        admin && trouble === 'missing' ? settings('button') : null)];
    });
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
