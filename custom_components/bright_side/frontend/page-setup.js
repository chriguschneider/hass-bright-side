// The last tab: a list of areas, each of which says what is set and opens over
// the page with a way back, and beside it what concerns the page itself.
//
// Only the house can be arranged here. The rest is in the settings of Home
// Assistant; its areas show what is set and lead there.

import { isArranged } from './config.js';
import { saveOptions } from './flow.js';
import { icon } from './icons.js';
import { Arrange, isDrafted } from './page-arrange.js';
import { arrow, box, keep, lines, rows, SETTINGS, toggle, wayBack } from './page-parts.js';
import { html } from './picture.js';

const SOURCES = { open_meteo: 'Open-Meteo', meteoswiss: 'MeteoSwiss' };
/** The areas in the order of all pages of this family: what it is about first. */
export const AREAS = { arrange: 'house', surfaces: 'panels', weather: 'weather', station: 'station' };

export class SetupTab {
  constructor(page) {
    this.page = page;
    this.list = html('section', { className: 'box areas' });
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
    this.overview = html('div', { className: 'setup' }, this.list, this.about);
    this.root = html('div', {}, this.overview);
  }

  update() {
    const { area, insight } = this.page;
    // Built once and kept: a field that is being filled in stays as it is.
    if (area === 'arrange' && !this.arrange) this.arrange = new Arrange(this.page);
    this.arrange?.update();
    if (area !== this.area) this.open(area);
    if (!area) this.fillList(insight.plant);
    else if (area !== 'arrange') this.fillArea(area, insight.plant);
  }

  /** Show the list or an area. The focus goes along, unless the page has just been opened. */
  open(area) {
    const { words } = this.page;
    const before = this.area;
    const moved = before !== undefined;
    this.area = area;
    if (!area) {
      this.root.replaceChildren(this.overview);
      this.fillList(this.page.insight.plant);
      if (moved) this.list.querySelector(`[data-focus="${before}"]`)?.focus({ preventScroll: true });
      return;
    }
    const title = html('h2', { tabIndex: -1, textContent: words(`${area}Title`) });
    this.inside = area === 'arrange' ? this.arrange.root : html('div');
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

  /** An area whose settings are in Home Assistant: what is set, and the way there. */
  fillArea(area, plant) {
    const { words, go, number } = this.page;
    const angles = ({ azimuth, tilt }) => words('angles', { azimuth: number(azimuth), tilt: number(tilt) });
    const pairs = area !== 'surfaces' ? [[words(area === 'weather' ? 'source' : 'dataStation'), this.saysOf(area, plant)]] : [
      ...plant.surfaces.map((s) => [s.name, [
        s.panels.length ? words(s.panels.length === 1 ? 'countPanel' : 'countPanels', { count: s.panels.length }) : null, angles(s),
      ].filter(Boolean).join(', ')]),
      ...(plant.facades ?? []).map((f) => [f.name, angles(f)]),
    ];
    keep(this.inside, [area, pairs], () => [html('section', { className: 'box' },
      html('p', { className: 'muted', textContent: words(`${area}Text`) }), rows(pairs), go(SETTINGS, words('openSettings'), 'settings', 'button main'))]);
  }
}
