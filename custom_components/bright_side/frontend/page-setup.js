// The last tab: a list of areas, each of which says what is set and opens over
// the page with a way back, and beside it what concerns the page itself.
//
// On top of the list is whether what the calculation needs arrives. Here the
// house is arranged, the weather source and the station are chosen and older
// days are fetched. The roofs and the facades are still set up in Home
// Assistant; their area shows what is set and leads there.

import { isArranged } from './config.js';
import { saveOptions } from './flow.js';
import { icon } from './icons.js';
import { namesOf } from './page-energy.js';
import { energyRows, groupsOf } from './page-energy-setup.js';
import { Arrange, isDrafted } from './page-arrange.js';
import { HistoryArea } from './page-history.js';
import { InputState, SOURCES, StationArea, WeatherArea } from './page-inputs.js';
import { arrow, box, failure, keep, lines, rows, SETTINGS, shapes, toggle, wayBack } from './page-parts.js';
import { html, svg } from './picture.js';

/** The areas in the order of all pages of this family: what it is about first. */
export const AREAS = { arrange: 'house', surfaces: 'panels', weather: 'weather', station: 'station', energy: 'energy', history: 'history' };

// How long the sheet laughs before its text is blacked out, in milliseconds.
const LAUGH = 800;

/** The sheet with the joke beside its switch: open, laughing or locked away. */
function sheet(locked) {
  const root = svg('svg', { class: 'joke', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('path', { d: 'M4 2.5h11l5 5v14H4zM15 2.5v5h5' }),
    svg('path', { class: 'grin', d: 'M8.5 11.2l1.3-1.4 1.3 1.4M13 11.2l1.3-1.4 1.3 1.4M8 14.2h8c-.4 2.8-2 4.3-4 4.3s-3.6-1.5-4-4.3z' }),
    svg('path', { class: 'censored', d: 'M6.5 10.4h11M6.5 14.4h11' }),
    svg('path', { class: 'straight', d: 'M9 18.7h6' }));
  let timer = null;
  const state = (name) => root.setAttribute('data-state', name);
  state(locked ? 'locked' : 'open');
  /** `laugh` once more before it is locked away, unless no movement is wanted. */
  const show = (lock, laugh = false) => {
    clearTimeout(timer);
    if (!lock) return void state('open');
    if (!laugh || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return void state('locked');
    state('laughing');
    timer = setTimeout(() => state('locked'), LAUGH);
  };
  return { root, show };
}

export class SetupTab {
  constructor(page) {
    this.page = page;
    this.list = html('section', { className: 'box areas' });
    this.inputs = new InputState(page);
    // Those that read and write for themselves while they are open.
    this.parts = { weather: new WeatherArea(page), station: new StationArea(page), history: new HistoryArea(page) };
    const { words, admin } = page;
    this.about = box(words('thisPage'),
      admin ? toggle({
        title: words('inSidebar'), text: words('inSidebarText'), on: true,
        sure: {
          question: words('hideAsk'), no: words('hideNo'), yes: words('hideYes'), harmless: true,
          get text() {
            return words(isDrafted(page.insight.plant.entry_id) ? 'hideThenDraft' : 'hideThen');
          },
        },
        run: (on) => saveOptions(page.hass, page.insight.plant.entry_id, { show_in_sidebar: on }, words),
        failed: (error) => words('notSaved', { value: error.message }),
      }) : null,
      html('p', { className: 'small muted', textContent: words('whoMay') }));
    if (admin) {
      const more = page.go(SETTINGS, '', 'settings', 'row');
      more.append(lines(words('moreOptions'), words('moreOptionsText')), arrow());
      this.about.append(more);
    }
    this.overview = html('div', { className: 'setup' }, html('div', { className: 'stack' }, this.inputs.root, this.list), this.about);
    this.root = html('div', {}, this.overview);
  }

  /** The entities whose values the open area shows, for the page. */
  get watches() {
    return this.parts[this.area]?.watches;
  }

  /** The last switch of this page; there once it is known how it stands. */
  fillHumour() {
    const { page } = this;
    const { words, admin, info } = page;
    if (!admin || typeof info?.no_humour !== 'boolean') return;
    if (this.humour) {
      if (this.humour.set(info.no_humour)) this.joke.show(info.no_humour);
      return;
    }
    this.joke = sheet(info.no_humour);
    this.humour = toggle({
      title: words('noHumour'), text: words('noHumourText'), on: info.no_humour, art: this.joke.root,
      run: async (on) => {
        await saveOptions(page.hass, page.insight.plant.entry_id, { no_humour: on }, words);
        // Not only with the next answer: the jokes go at once.
        page.info = { ...page.info, no_humour: on };
        page.update();
      },
      done: (on) => {
        this.joke.show(on, true);
        return words(on ? 'jokeLocked' : 'jokeOpen');
      },
      failed: (error) => words('notSaved', { value: error.message }),
    });
    this.about.append(this.humour);
  }

  update() {
    const { area, insight } = this.page;
    this.fillHumour();
    // Built once and kept: a field that is being filled in stays as it is.
    if (area === 'arrange' && !this.arrange) this.arrange = new Arrange(this.page);
    this.arrange?.update();
    if (area !== this.area) this.open(area);
    if (!area) {
      this.parts.history.peek();
      this.inputs.update();
      this.fillList(insight.plant);
    } else if (this.parts[area]) this.parts[area].update();
    else if (area === 'surfaces') this.fillSurfaces(insight.plant);
    else if (area === 'energy') this.fillEnergy();
  }

  /** Somebody goes to another tab, or the page goes away. */
  leave() {
    for (const part of Object.values(this.parts)) part.leave();
  }

  /** Show the list or an area. The focus goes along, unless the page has just been opened. */
  open(area) {
    const { words } = this.page;
    const before = this.area;
    const moved = before !== undefined;
    this.area = area;
    if (this.parts[before]) this.parts[before].leave();
    if (!area) {
      this.root.replaceChildren(this.overview);
      this.fillList(this.page.insight.plant);
      if (moved) this.list.querySelector(`[data-focus="${before}"]`)?.focus({ preventScroll: true });
      return;
    }
    const title = html('h2', { tabIndex: -1, textContent: words(`${area}Title`) });
    this.inside = (area === 'arrange' ? this.arrange : this.parts[area])?.root ?? html('div');
    this.root.replaceChildren(html('div', { className: 'area-head' },
      wayBack(words('tabSetup'), () => this.page.navigate(this.page.address('setup'))), title), this.inside);
    if (moved) title.focus({ preventScroll: true });
  }

  /** What is set in an area, in one line. */
  saysOf(area, { entry_id: plantId, surfaces, facades = [], arrangement }) {
    const { words, info } = this.page;
    const panels = surfaces.reduce((sum, s) => sum + s.panels.length, 0);
    const source = info?.forecast && (SOURCES[info.forecast.source] ?? info.forecast.source);
    return {
      arrange: () => words(isDrafted(plantId) ? 'unsaved' : isArranged(arrangement ?? {}) ? 'byHand' : 'byItself'),
      surfaces: () => [[surfaces.length, 'countSurface'], [panels, 'countPanel'], [facades.length, 'countFacade']]
        .filter(([count]) => count).map(([count, key]) => words(count === 1 ? key : `${key}s`, { count })).join(', '),
      weather: () => (!info ? '' : source ?? words('notChosen')),
      station: () => (!info ? '' : words(info.station ? 'chosen' : 'notChosen')),
      energy: () => {
        const { energy } = this.page;
        if (!energy) return '';
        const parts = groupsOf(energy.set);
        return parts.length ? namesOf(this.page, parts) : words('notChosen');
      },
      history: () => this.parts.history.since,
    }[area]();
  }

  fillList(plant) {
    const { page } = this;
    const { words } = page;
    const shown = Object.keys(AREAS).map((area) => [area, this.saysOf(area, plant)]);
    keep(this.list, shown, () => shown.map(([area, text]) => {
      const row = page.go(page.address('setup', page.plantId, area), '', area, 'row');
      row.append(html('i', { className: 'round' }, icon(AREAS[area])), lines(words(`${area}Title`), text), arrow());
      return row;
    }));
  }

  /** What is set for house, grid, battery and prices, and the way to change it. */
  fillEnergy() {
    const { words, go, energy, failed } = this.page;
    const shown = energy ? [energy.set, energy.missing, energy.late, energy.statistics] : [energy === null, failed];
    keep(this.inside, shown, () => {
      if (energy === null) return [box(words('energyTitle'), html('p', { textContent: words('needsRestart') }))];
      if (!energy) {
        return [box(words('energyTitle'), failed
          ? failure(words, { what: words('noInfo'), why: failed, retry: () => this.page.refresh() })
          : shapes(words, ['100%', '160px']))];
      }
      return [html('section', { className: 'box' },
        html('p', { className: 'muted', textContent: words('energyText') }),
        rows(energyRows(this.page, energy)),
        html('p', { className: 'small muted note-line', textContent: words('energyHow') }),
        go(SETTINGS, words('openSettings'), 'settings', 'button main'))];
    });
  }

  /** The roofs and the facades as they are, and the way to where they are set up. */
  fillSurfaces(plant) {
    const { words, go, number } = this.page;
    const angles = ({ azimuth, tilt }) => words('angles', { azimuth: number(azimuth), tilt: number(tilt) });
    const pairs = [
      ...plant.surfaces.map((s) => [s.name, [
        s.panels.length ? words(s.panels.length === 1 ? 'countPanel' : 'countPanels', { count: s.panels.length }) : null, angles(s),
      ].filter(Boolean).join(', ')]),
      ...(plant.facades ?? []).map((f) => [f.name, angles(f)]),
    ];
    keep(this.inside, pairs, () => [html('section', { className: 'box' },
      html('p', { className: 'muted', textContent: words('surfacesText') }), rows(pairs), go(SETTINGS, words('openSettings'), 'settings', 'button main'))]);
  }
}
