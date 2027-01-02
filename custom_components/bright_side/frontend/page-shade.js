// A view of Solar: what shade takes from every panel over the year, on the
// house, and everything about the panel that is chosen.

import { House } from './page-house.js';
import { LEARNED_ENOUGH, nameOf, PanelBox, shadeOfPanel } from './page-panel-box.js';
import { empty } from './page-parts.js';
import { html, quip } from './picture.js';

export class ShadeTab {
  // The panel whose box is shown.
  chosen = null;

  constructor(page) {
    this.page = page;
    const { words } = page;
    this.aside = quip('');
    this.empty = empty(words('shadeEmpty'), page.go(page.address('solar'), words('showPanels'), 'panels', 'button main'), this.aside);
    this.house = new House(words, (key) => this.choose(key));
    this.average = html('span', { className: 'value' });
    this.drawing = html('section', { className: 'box drawing' },
      html('div', { className: 'top' }, html('h2', { textContent: words('shadeYear') }), this.average), this.house.root);
    this.box = new PanelBox(page, () => this.update());
    // Says to a screen reader that something else is shown now.
    this.said = html('p', { className: 'unseen', attributes: { role: 'status' } });
    this.content = html('div', { className: 'beside' }, this.drawing, this.box.root);
    this.root = html('div', { className: 'stack' }, this.empty, this.content, this.said);
  }

  choose(key) {
    this.chosen = key;
    const cell = this.page.insight.cells.find((c) => c.key === key);
    if (cell) this.said.textContent = this.page.words('chosenPanel', { panel: nameOf(cell) });
    this.update();
  }

  update() {
    const { insight, words, number, hass } = this.page;
    const { shading, cells, plant } = insight;
    // A house of which no panel has anything learned would say less than one sentence.
    const learned = Boolean(shading?.panels.some((p) => Object.keys(p.blocked).length));
    // What was just forgotten still has its answer to show.
    const shows = learned || this.box.notes.size > 0;
    this.empty.hidden = shows;
    // Only once it is read: what is missing is not the same as nothing learned.
    this.aside.textContent = this.page.quips && shading && !shows ? words('quipShade') : '';
    this.content.hidden = !shows;
    if (!shows) return;
    const years = new Map(cells.map((c) => [c.key, shadeOfPanel(shading, c)?.year ?? null]));
    // The first one shown is the one with the most shade; then it stays.
    if (!cells.some((c) => c.key === this.chosen)) {
      const most = (cell) => years.get(cell.key)?.blocked ?? -1;
      this.chosen = cells.reduce((a, b) => (most(b) > most(a) ? b : a), cells[0])?.key ?? null;
    }
    this.house.show({
      plant, latitude: hass.config?.latitude,
      cells: new Map(cells.map((cell) => [cell.key, this.onHouse(cell, years.get(cell.key))])),
    });
    const known = [...years.values()].filter(Boolean);
    this.average.textContent = known.length
      ? words('onAverage', { value: number(Math.round((100 * known.reduce((sum, y) => sum + y.blocked, 0)) / known.length)) })
      : '';
    this.box.show(this.chosen);
  }

  /** What stands on a panel; without a year, from shade or an older integration, nothing. */
  onHouse(cell, year) {
    const { words, number } = this.page;
    const share = year ? Math.round(year.blocked * 100) : null;
    const pale = Boolean(year) && year.learned < LEARNED_ENOUGH;
    return {
      text: share === null ? '' : share ? words('percent', { value: number(share) }) : '–',
      share: null,
      pale,
      // Darker with more shade, as far as the number on it stays readable.
      tint: year ? Math.min(0.9, year.blocked * 2.8) : 0,
      pressed: cell.key === this.chosen,
      label: [
        share === null ? nameOf(cell) : `${nameOf(cell)}: ${words('sunMissing', { value: number(share) })}`,
        pale ? words('notFully') : null,
      ].filter(Boolean).join(', '),
    };
  }
}
