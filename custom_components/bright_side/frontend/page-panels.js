// A view of Solar: the energy of every panel on the house and in a list, and its
// share of the best panel of the same surface.

import { energyUnit, languageOf } from './format.js';
import { mark } from './icons.js';
import { House } from './page-house.js';
import { arrow, choice, failure, keep, shapes } from './page-parts.js';
import { loadPeriod, PERIODS, tableOf } from './page-periods.js';
import { html } from './picture.js';

export class PanelsTab {
  period = 'today';
  // Of a period before today: { from, to, days, energy }, or an error.
  past = null;
  // When the chosen period could not be read: { round }, that of the page.
  missed = null;

  constructor(page) {
    this.page = page;
    const { words } = page;
    this.choice = choice({
      label: words('period'), options: Object.keys(PERIODS).map((period) => [period, words(period)]), run: (period) => this.choose(period),
    });
    this.about = html('p', { className: 'about', attributes: { role: 'status' } });
    this.table = html('div', { className: 'surfaces' });
    this.instead = html('div');
    this.house = new House(words, (key, opener) => page.card.openCell(key, opener));
    this.title = html('h2');
    this.drawing = html('section', { className: 'box drawing', hidden: true }, this.title, this.house.root);
    this.root = html('div', { className: 'stack' }, html('div', { className: 'bar-above' }, this.choice.root, this.about), this.instead, this.drawing, this.table);
  }

  choose(period) {
    this.period = period;
    this.missed = null;
    this.update();
  }

  /** Ask for a period once; the values shown stay until the answer is there. */
  async load(period) {
    const { insight, hass, round } = this.page;
    const ids = insight.cells.map((c) => c.power).filter(Boolean);
    try {
      const past = await loadPeriod(hass, ids, PERIODS[period]);
      if (this.period === period) Object.assign(this, { past: { period, ...past }, missed: null });
    } catch (error) {
      console.warn('bright-side-page: no values of past days', error);
      if (this.period === period) this.missed = { round };
      // What was read before is still true.
      if (this.period === period && !(this.past?.period === period && !this.past.failed)) this.past = { period, failed: true, energy: new Map() };
    }
    if (this.period === period) this.show();
  }

  update() {
    this.choice.show(this.period);
    // Dashes and stripes would say that nothing was recorded.
    if (this.period === 'today') return void (this.page.insight.settled ? this.show() : this.wait());
    // States arrive every few seconds. What failed is asked again by its button,
    // or when the page reads everything anew.
    if (this.missed && this.missed.round === this.page.round) return void this.show();
    // Not the values of another period under the name of this one.
    if (this.past?.period !== this.period) this.wait();
    this.load(this.period);
  }

  wait() {
    this.about.textContent = '';
    this.table.hidden = this.drawing.hidden = true;
    keep(this.instead, 'loading', () => [shapes(this.page.words, ['100%', '180px'], ['100%', '180px'])]);
  }

  show() {
    const { insight, words, number, hass, review, card } = this.page;
    const today = this.period === 'today';
    const { past } = this;
    const failed = Boolean(today ? insight.settled && !insight.day : past.failed);
    this.table.hidden = this.drawing.hidden = failed;
    keep(this.instead, [failed, this.period], () => (!failed ? [] : [failure(words, {
      what: words(today ? 'noDay' : 'noPastError'), why: words('noDayWhy'), retry: () => (today ? card.retry() : this.load(this.period)),
    })]));
    if (failed) return void (this.about.textContent = '');
    const kwh = today ? insight.values.kwh : new Map(insight.cells.map((c) => [c.key, past.energy.get(c.power) ?? null]));
    const table = tableOf(insight.cells, kwh);
    const sums = table.map((g) => g.total).filter((t) => t !== null);
    const total = sums.length ? sums.reduce((a, b) => a + b, 0) : null;
    const date = new Intl.DateTimeFormat(languageOf(hass), { day: 'numeric', month: 'long', timeZone: hass.config?.time_zone });
    const dates = today ? [] : [past.period === 'yesterday' ? date.format(past.from) : date.formatRange(past.from, past.to - 1)];
    const said = total === null
      ? [...dates, today && !insight.settled ? '' : words(today ? 'noChart' : 'noPast')]
      : [...dates, words('inAll', { value: number(total, total < 100 ? 1 : 0) }),
        ...(today || past.period === 'yesterday' ? [] : [words('daysWithValues', { count: past.days, all: PERIODS[past.period] })])];
    const text = said.join(' · ');
    if (this.about.textContent !== text) this.about.textContent = text;
    // One unit on the house and in the list, or nothing could be compared.
    const { unit, digits, of } = energyUnit(kwh.values());
    const looks = new Set(today && insight.settled ? review.looks.map((l) => l.cell.key) : []);
    const shown = table.map(({ surface, total: sum, rows }) => ({
      name: surface.name,
      total: sum === null ? '–' : `${number(sum, 1)}\u00a0kWh`,
      rows: rows.map(({ cell, kwh: value, share }) => ({
        key: cell.key,
        label: cell.label ?? words('whole'),
        amount: value === null ? '–' : `${number(of(value), digits)}\u00a0${unit}`,
        written: number(of(value), digits),
        share: share === null ? null : Math.round(share * 100),
        unknown: value === null,
        look: looks.has(cell.key),
      })),
    }));
    keep(this.table, shown, () => shown.map((surface) => this.surface(surface)));
    this.draw(shown, unit);
  }

  draw(shown, unit) {
    const { insight, words, hass } = this.page;
    const title = words('everyPanel', { unit });
    if (this.title.textContent !== title) this.title.textContent = title;
    const cells = new Map(shown.flatMap(({ name, rows }) => rows.map((row) => [row.key, {
      text: row.written,
      share: row.share === null ? null : row.share / 100,
      state: row.unknown ? 'unknown' : row.look ? 'weak' : undefined,
      label: this.said(name, row),
    }])));
    this.house.show({ plant: insight.plant, latitude: hass.config?.latitude, cells });
  }

  /** A panel in words, the same on the house and in the list. */
  said(name, { label, amount, share, unknown, look }) {
    const { words, number } = this.page;
    return [
      `${name} ${label}: ${unknown ? words('noData') : amount}`,
      share === null ? null : words('ofBest', { value: number(share) }),
      look ? words('looks') : null,
    ].filter(Boolean).join(', ');
  }

  surface({ name, total, rows }) {
    const { words, number } = this.page;
    return html('section', { className: 'box' },
      html('div', { className: 'top' }, html('h2', { textContent: name }), html('span', { className: 'value', textContent: total })),
      ...rows.map((panel) => {
        const { key, label, amount, share, unknown, look } = panel;
        const fill = html('s');
        fill.style.width = `${share ?? 0}%`;
        const row = html('button', { type: 'button', className: 'panel-row', attributes: {
          'aria-haspopup': 'dialog',
          'aria-label': this.said(name, panel),
        } },
          html('span', { className: 'label' }, html('span', { textContent: label }), look ? mark('notice') : null),
          html('span', { className: unknown ? 'track unknown' : share === null ? 'track none' : 'track' }, fill),
          html('span', { className: 'number', textContent: amount }),
          html('span', { className: 'number share', textContent: share === null ? '' : `${number(share)}\u00a0%` }),
          arrow());
        row.dataset.focus = key;
        row.addEventListener('click', () => this.page.card.openCell(key, row));
        return row;
      }));
  }
}
