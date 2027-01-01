// The second tab: the energy of every panel, and its share of the best panel
// of the same surface.

import { button, keep } from './page-parts.js';
import { loadPeriod, PERIODS, tableOf } from './page-periods.js';
import { html } from './picture.js';

export class PanelsTab {
  period = 'today';
  // Of a period before today: { from, to, days, energy }, or an error.
  past = null;

  constructor(page) {
    this.page = page;
    const { words } = page;
    this.choice = html('div', { className: 'choice', attributes: { role: 'group', 'aria-label': words('period') } },
      ...Object.keys(PERIODS).map((period) => {
        const chip = button({ text: words(period), run: () => this.choose(period) });
        chip.dataset.period = period;
        return chip;
      }));
    this.about = html('p', { className: 'about', attributes: { role: 'status' } });
    this.table = html('div', { className: 'surfaces' });
    this.root = html('div', {}, html('div', { className: 'bar-above' }, this.choice, this.about), this.table);
  }

  choose(period) {
    this.period = period;
    this.update();
  }

  /** Ask for a period once; the values shown stay until the answer is there. */
  async load(period) {
    const { insight, hass } = this.page;
    const ids = insight.cells.map((c) => c.power).filter(Boolean);
    try {
      const past = await loadPeriod(hass, ids, PERIODS[period]);
      if (this.period === period) this.past = { period, ...past };
    } catch (error) {
      console.warn('bright-side-page: no values of past days', error);
      if (this.period === period) this.past = { period, failed: true, energy: new Map() };
    }
    if (this.period === period) this.show();
  }

  update() {
    for (const chip of this.choice.children) chip.setAttribute('aria-pressed', String(chip.dataset.period === this.period));
    if (this.period === 'today') return void this.show();
    // Not the values of another period under the name of this one.
    if (this.past?.period !== this.period) this.wait();
    this.load(this.period);
  }

  wait() {
    this.about.textContent = this.page.words('loading');
    this.table.classList.add('old');
  }

  show() {
    this.table.classList.remove('old');
    const { insight, words, number, hass } = this.page;
    const today = this.period === 'today';
    const { past } = this;
    const kwh = today ? insight.values.kwh : new Map(insight.cells.map((c) => [c.key, past.energy.get(c.power) ?? null]));
    const table = tableOf(insight.cells, kwh);
    const sums = table.map((g) => g.total).filter((t) => t !== null);
    const total = sums.length ? sums.reduce((a, b) => a + b, 0) : null;
    const date = new Intl.DateTimeFormat(hass.locale?.language, { day: 'numeric', month: 'long', timeZone: hass.config?.time_zone });
    const dates = today ? [] : [past.period === 'yesterday' ? date.format(past.from) : date.formatRange(past.from, past.to - 1)];
    const said = total === null
      ? [...dates, words(today ? (insight.day || !insight.settled ? 'noChart' : 'noDay') : past.failed ? 'noPastError' : 'noPast')]
      : [...dates, words('inAll', { value: number(total, total < 100 ? 1 : 0) }),
        ...(today || past.period === 'yesterday' ? [] : [words('daysWithValues', { count: past.days, all: PERIODS[past.period] })])];
    const text = said.join(' · ');
    if (this.about.textContent !== text) this.about.textContent = text;
    // A panel of a month has other numbers than one of a winter morning.
    const digits = Math.max(...[...kwh.values()].map((v) => v ?? 0), 0) >= 10 ? 1 : 2;
    const shown = table.map(({ surface, total: sum, rows }) => ({
      name: surface.name,
      total: sum === null ? '–' : `${number(sum, 1)} kWh`,
      rows: rows.map(({ cell, kwh: value, share }) => ({
        key: cell.key,
        label: cell.label ?? words('whole'),
        amount: number(value, digits),
        share: share === null ? null : Math.round(share * 100),
      })),
    }));
    keep(this.table, shown, () => shown.map((surface) => this.surface(surface)));
  }

  surface({ name, total, rows }) {
    const { words, number } = this.page;
    return html('section', { className: 'box' },
      html('header', {}, html('h2', { textContent: name }), html('span', { className: 'total', textContent: total })),
      ...rows.map(({ key, label, amount, share }) => {
        const fill = html('s');
        fill.style.width = `${share ?? 0}%`;
        const row = html('button', { type: 'button', className: 'panel-row', attributes: {
          'aria-haspopup': 'dialog',
          'aria-label': [`${name} ${label}: ${amount} kWh`, share === null ? null : words('ofBest', { value: number(share) })]
            .filter(Boolean).join(', '),
        } },
          html('span', { textContent: label }),
          html('span', { className: share === null ? 'track none' : 'track' }, fill),
          html('span', { className: 'number', textContent: amount }),
          html('span', { className: 'number share', textContent: share === null ? '' : `${number(share)} %` }));
        row.dataset.focus = key;
        row.addEventListener('click', () => this.page.card.openCell(key, row));
        return row;
      }));
  }
}
