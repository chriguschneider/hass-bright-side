// What the views of Solar with periods share: the bar that pages through days,
// weeks, months and years, how a period is read, what is said when that fails
// or when there is no past, and the box with a number and bars over time.

import { within } from './day.js';
import { energyUnit, languageOf } from './format.js';
import { bars } from './page-bars.js';
import { periodBar, periodOf } from './page-calendar.js';
import { dateIn } from './page-day.js';
import { silentPanels } from './page-history.js';
import { failure, keep, shapes } from './page-parts.js';
import { html } from './picture.js';

const isKnown = (value) => value !== null && value !== undefined;

/** An energy in kWh as it stands in a sentence. */
export function amountOf(number, kwh) {
  const small = Math.round(kwh * 1000) < 1000;
  const value = small ? kwh * 1000 : kwh;
  return `${number(value, small || Math.round(value * 10) >= 1000 ? 0 : 1)}\u00a0${small ? 'Wh' : 'kWh'}`;
}

export class PagedView {
  kind = 'day';
  offset = 0;
  // From the last answer: the oldest day stored, whether there are statistics,
  // and the names of the panels that have none.
  first = null;
  statistics = null;
  silent = [];
  // The last period that was read, { key, round, period } and what `read` returned.
  data = null;
  // The one asked for, and the one that could not be read: { key, round }.
  asked = null;
  missed = null;
  // Only the answer to the last question counts.
  turn = 0;

  constructor(page) {
    this.page = page;
    const { words } = page;
    this.period = periodBar({
      texts: Object.fromEntries(['day', 'week', 'month', 'year', 'earlier', 'later'].map((name) => [name, words(name)]).concat([['label', words('period')]])),
      choose: (kind) => this.go(kind, 0),
      step: (by) => this.go(this.kind, this.offset + by),
    });
    // Stands beside the choice of the view.
    this.bar = this.period.root;
    this.note = html('div', { className: 'stack' });
    this.instead = html('div');
  }

  /** Whether Day goes on to tomorrow. */
  get ahead() {
    return false;
  }

  /** Somebody looks elsewhere: days that are being fetched are read again then. */
  leave() {
    if (this.data?.answer?.fetch?.running) this.data.round = -1;
  }

  go(kind, offset) {
    Object.assign(this, { kind, offset, missed: null });
    this.update();
  }

  get today() {
    return dateIn(Date.now(), this.page.hass.config?.time_zone);
  }

  /** The chosen period, and what it is known by. */
  chosen() {
    const today = this.today;
    const period = periodOf(this.kind, this.offset, today, { first: this.first, ahead: this.ahead });
    this.offset = period.offset;
    return { period, today, key: JSON.stringify([period.kind, period.start, period.end, today]) };
  }

  update() {
    const { period, today, key } = this.chosen();
    const { round } = this.page;
    const fresh = (what) => what?.key === key && what.round === round;
    // What is on its way for another period is not wanted any more.
    if (this.asked && this.asked.key !== key) {
      this.turn++;
      this.asked = null;
    }
    // States arrive every few seconds. What failed is asked again by its button,
    // or when the page reads everything anew.
    if (!fresh(this.data) && !fresh(this.asked) && !fresh(this.missed)) this.load(period, today, key);
    this.show();
  }

  /** Ask for a period; the values shown stay until the answer is there. */
  async load(period, today, key) {
    const { hass, plantId, round } = this.page;
    const turn = ++this.turn;
    this.asked = { key, round };
    const history = async (start, end) => within(hass.callWS({
      type: 'bright_side/history', ...(start ? { start, end } : {}), ...(plantId ? { entry_id: plantId } : {}),
    }));
    try {
      const read = await this.read(period, today, history);
      const { answer } = read;
      const silent = await silentPanels(this.page, answer?.statistics?.missing);
      if (turn !== this.turn) return;
      Object.assign(this, {
        first: answer?.first ?? null, statistics: answer?.statistics ?? null, silent,
        data: { key, round, period, ...read }, missed: null,
      });
    } catch (error) {
      if (turn !== this.turn) return;
      console.warn('bright-side-page: no values of past days', error);
      this.missed = { key, round };
    }
    this.asked = null;
    // The arrow back depends on what the answer says.
    this.show();
  }

  // --- Words -------------------------------------------------------------------

  /** A date written out; `options` are those of Intl. */
  format(options) {
    return new Intl.DateTimeFormat(languageOf(this.page.hass), { ...options, timeZone: 'UTC' });
  }

  date(date, options = { weekday: 'short', day: 'numeric', month: 'long' }) {
    const year = date.slice(0, 4) === this.today.slice(0, 4) ? {} : { year: 'numeric' };
    return this.format({ ...options, ...year }).format(Date.parse(`${date}T12:00:00Z`));
  }

  /** The name of a period. */
  nameOf(period) {
    const { words } = this.page;
    const { kind, offset, start, end } = period;
    if (kind === 'day') return offset > 0 ? words('tomorrow') : offset ? this.date(start) : words('periodToday');
    if (kind === 'week') {
      const other = [start, end].some((d) => d.slice(0, 4) !== this.today.slice(0, 4));
      return this.format({ day: 'numeric', month: 'short', ...(other ? { year: 'numeric' } : {}) })
        .formatRange(Date.parse(`${start}T12:00:00Z`), Date.parse(`${end}T12:00:00Z`));
    }
    if (!offset) return words(kind === 'month' ? 'last30' : 'last12');
    return kind === 'year' ? start.slice(0, 4) : this.format({ month: 'long', year: 'numeric' }).format(Date.parse(`${start}T12:00:00Z`));
  }

  /** An energy in kWh as it stands in a sentence. */
  amount(kwh) {
    return amountOf(this.page.number, kwh);
  }

  // --- Drawing -------------------------------------------------------------------

  /** Why there is nothing further back, and which panels have no past at all. */
  showNotes(period, key) {
    const { words, admin } = this.page;
    const read = this.data?.key === key;
    const older = admin && read && !period.back && this.statistics?.available !== false;
    const lines = [
      older ? `${this.first ? words('firstStored', { date: this.date(this.first, { day: 'numeric', month: 'long' }) }) : words('nothingYet')} ${words('olderDays')}` : null,
      this.statistics?.available === false ? words('noStatistics') : null,
      this.silent.length ? words('noStatisticsOf', { panels: new Intl.ListFormat(languageOf(this.page.hass)).format(this.silent) }) : null,
    ].filter(Boolean);
    this.note.hidden = !lines.length;
    const { plantId } = this.page;
    keep(this.note, [lines, older, plantId], () => [
      ...lines.map((textContent) => html('p', { className: 'muted small', textContent })),
      older ? this.page.go(this.page.address('setup', plantId, 'history'), words('olderLink'), 'older', 'button older') : null,
    ]);
  }

  /** The notice that a period could not be read; `view` is what stays instead. */
  failed(period, today, key, view) {
    const { words } = this.page;
    return failure(words, {
      what: words(period.kind === 'day' && period.offset === 0 ? 'noBefore' : 'noPeriod', { when: this.nameOf(period) }),
      why: view && view.start !== period.start ? words('stillShown', { when: this.nameOf(view) }) : words('noDayWhy'),
      retry: () => {
        this.missed = null;
        return this.load(period, today, key);
      },
    });
  }

  /** Shapes where what was asked for is not there yet. */
  shapes() {
    return shapes(this.page.words, ['100%', '180px'], ['100%', '180px']);
  }
}

/** A box with a big number, a sentence beside it and bars over time. A picked bar takes their place. */
export class Course {
  // The picked bar, by its date or time.
  picked = null;
  drawn = 0;

  constructor(page, focus) {
    this.page = page;
    this.focus = focus;
    this.title = html('h2');
    this.value = html('b', { className: 'number' });
    this.text = html('span', { className: 'say' });
    this.aside = html('span', { className: 'quip', hidden: true });
    this.stat = html('p', { className: 'stat' }, this.value, this.text, this.aside);
    this.chart = html('div');
    this.root = html('section', { className: 'box course', hidden: true }, this.title, this.stat, this.chart);
  }

  /**
   * `items`: [{ key, label, name, value, before, missing, again, says }], the
   * energies in kWh. With `parts` a bar is a sum of them and `value` its total.
   * `shown` is written for a picked bar in place of the value with its unit.
   * `line`, `threshold` and `top` are those of `bars`, in kWh like the items.
   * `summary`: { value, text } as long as no bar is picked, `quip` beside it.
   * `series` are those of `bars`; `before` is drawn where it has a `pale`.
   * `unit` is like `energyUnit` returns it, without it the one that fits.
   * `empty` is said when there is nothing to draw and `summary.total` is there.
   * `instead`: a bar without a measured value names `before`, if nothing is missing.
   */
  show({
    title, summary, items, series, beside, now = null, current = null, unit = null, numbers = true, instead = false, label, empty,
    line = null, threshold = null, top = null, quip = null,
  }) {
    const { words, number } = this.page;
    if (this.title.textContent !== title) this.title.textContent = title;
    this.summary = summary;
    this.quip = quip;
    const drawn = items.some((i) => isKnown(i.value) || isKnown(i.before));
    const fit = unit ?? energyUnit(items.flatMap((i) => [i.value, i.before]));
    const most = Math.max(0, ...items.flatMap((i) => [fit.of(i.value) ?? 0, fit.of(i.before) ?? 0]));
    const digits = unit ? unit.digits : fit.unit === 'Wh' || most >= 100 ? 0 : 1;
    const write = (value) => number(value, digits);
    this.says = items.map((i) => {
      // Of a bar without a measured value the forecast says most, if nothing is missing.
      const value = i.value ?? (instead && !i.missing ? i.before : null);
      const shown = i.shown ?? (isKnown(value) ? `${write(fit.of(value))}\u00a0${fit.unit}` : '–');
      return { key: i.key, value: shown, text: i.says.filter(Boolean).join(' · ') };
    });
    const picture = {
      entries: items.map((i) => ({
        label: i.label, name: i.name,
        ...(i.parts ? { parts: i.parts.map((v) => fit.of(v)) } : { full: fit.of(i.value), pale: series.pale ? fit.of(i.before) : null }),
        missing: i.missing, current: i.key === current, again: i.again, ahead: i.ahead,
      })),
      series, beside, now, numbers, unit: fit.unit, label,
      ...(line ? { line: { ...line, values: line.values.map((v) => fit.of(v)) } } : {}),
      ...(threshold ? { threshold } : {}), ...(top === null ? {} : { top }),
    };
    // A period without any value says so once, above.
    keep(this.chart, [picture, drawn, digits], () => {
      if (!drawn) return summary.total === null ? [] : [html('p', { className: 'muted', textContent: empty })];
      const turn = ++this.drawn;
      const picked = this.says.findIndex((s) => s.key === this.picked);
      const chart = bars({
        ...picture, picked: picked < 0 ? null : picked, write, words,
        // A chart that is replaced loses the focus and would take the bar back.
        onPick: (at) => {
          if (turn !== this.drawn) return;
          this.picked = this.says[at]?.key ?? null;
          this.showStat();
        },
      });
      // So that keyboard users stay on it when it is drawn anew.
      chart.firstChild.dataset.focus = this.focus;
      return [chart];
    });
    this.showStat();
  }

  showStat() {
    const said = this.says.find((s) => s.key === this.picked) ?? this.summary;
    this.value.textContent = said.value;
    this.text.textContent = said.text;
    // The joke belongs to the sentence of the whole, not to a picked bar.
    this.aside.textContent = this.quip ?? '';
    this.aside.hidden = !this.quip || said !== this.summary;
  }
}
