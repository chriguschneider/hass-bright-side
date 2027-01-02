// A view of Solar: what the plant delivered in a day, a week, a month or a year,
// over time, and the energy of every panel on the house and in a list with its
// share of the best panel of the same surface.

import { within } from './day.js';
import { clockIn, energyUnit, languageOf } from './format.js';
import { mark } from './icons.js';
import { bars } from './page-bars.js';
import { before, periodBar, periodOf } from './page-calendar.js';
import { hoursOf, litHours } from './page-course.js';
import { dateIn } from './page-day.js';
import { silentPanels } from './page-history.js';
import { House } from './page-house.js';
import { PanelBox } from './page-panel-box.js';
import { arrow, failure, keep, shapes } from './page-parts.js';
import { dayRange, loadDayOf, measuredOf, monthsOf, panelsOf, tableOf, totalOf } from './page-periods.js';
import { html } from './picture.js';

const HOUR = 3_600_000;
const isKnown = (value) => value !== null && value !== undefined;

const isToday = (period) => period.kind === 'day' && period.offset === 0;
// The last 30 days and every year stand beside the time before.
const compares = (period) => period.kind === 'year' || (period.kind === 'month' && period.offset === 0);

export class PanelsTab {
  kind = 'day';
  offset = 0;
  // From the last answer: the oldest day stored, whether there are statistics,
  // and the names of the panels that have none.
  first = null;
  statistics = null;
  silent = [];
  // The last period that was read, { key, round, period, answer, earlier, day }.
  data = null;
  // The one asked for, and the one that could not be read: { key, round }.
  asked = null;
  missed = null;
  // Only the answer to the last question counts.
  turn = 0;
  // The picked bar, by its date or time.
  picked = null;
  drawn = 0;
  order = '';
  // The panel "Needs you" led to, whose box is shown, and whether it still has to be scrolled to.
  opened = null;
  arriving = false;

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
    this.courseTitle = html('h2');
    this.value = html('b', { className: 'number' });
    this.text = html('span', { className: 'say' });
    this.stat = html('p', { className: 'stat' }, this.value, this.text);
    this.chart = html('div');
    this.course = html('section', { className: 'box course', hidden: true }, this.courseTitle, this.stat, this.chart);
    this.house = new House(words, (key, opener) => page.card.openCell(key, opener));
    this.title = html('h2');
    this.drawing = html('section', { className: 'box drawing', hidden: true }, this.title, this.house.root);
    this.table = html('div', { className: 'surfaces', hidden: true });
    this.box = new PanelBox(page, () => this.update());
    this.above = html('div', { className: 'beside' }, this.drawing, this.box.root);
    this.content = html('div', { className: 'stack' }, this.above, this.course, this.table);
    this.root = html('div', { className: 'stack' }, this.note, this.instead, this.content);
  }

  /** Somebody looks elsewhere: days that are being fetched are read again then. */
  leave() {
    this.opened = null;
    if (this.data?.answer?.fetch?.running) this.data.round = -1;
  }

  go(kind, offset) {
    Object.assign(this, { kind, offset, missed: null, picked: null, opened: null });
    this.update();
  }

  get today() {
    return dateIn(Date.now(), this.page.hass.config?.time_zone);
  }

  /** The chosen period, and what it is known by. */
  chosen() {
    const today = this.today;
    const period = periodOf(this.kind, this.offset, today, { first: this.first });
    this.offset = period.offset;
    return { period, today, key: JSON.stringify([period.kind, period.start, period.end, today]) };
  }

  update() {
    // The panel that "Needs you" leads to is chosen in today's numbers.
    const { wanted } = this.page;
    if (wanted) Object.assign(this, { kind: 'day', offset: 0, missed: null, picked: null });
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
    if (wanted) {
      this.page.wanted = null;
      Object.assign(this, { opened: wanted, arriving: true });
    }
    this.show();
  }

  /** The box of the panel that was asked for, once the numbers of today are drawn. */
  showBox(shown) {
    this.box.show(shown ? this.opened : null);
    if (!this.arriving || this.box.root.hidden) return;
    this.arriving = false;
    this.box.title.focus({ preventScroll: true });
    this.box.root.scrollIntoView({ block: 'nearest' });
  }

  /** Ask for a period; the values shown stay until the answer is there. */
  async load(period, today, key) {
    const { hass, insight, plantId, round } = this.page;
    const turn = ++this.turn;
    this.asked = { key, round };
    const ids = insight.cells.map((c) => c.power).filter(Boolean);
    const history = async (start, end) => within(hass.callWS({
      type: 'bright_side/history', ...(start ? { start, end } : {}), ...(plantId ? { entry_id: plantId } : {}),
    }));
    try {
      const past = period.kind !== 'day' && compares(period) ? before(period) : null;
      const [answer, earlier, day] = await Promise.all([
        // Of a day only what is stored about the history as a whole is needed.
        period.kind === 'day' ? history() : history(period.start, period.end < today ? period.end : today),
        past && history(past.start, past.end),
        period.kind === 'day' && period.offset ? within(loadDayOf(hass, ids, period.start)) : null,
      ]);
      const silent = await silentPanels(this.page, answer?.statistics?.missing);
      if (turn !== this.turn) return;
      Object.assign(this, {
        first: answer?.first ?? null, statistics: answer?.statistics ?? null, silent,
        data: { key, round, period, answer, past, earlier, day }, missed: null,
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
    if (kind === 'day') return offset ? this.date(start) : words('periodToday');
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
    const small = Math.round(kwh * 1000) < 1000;
    const value = small ? kwh * 1000 : kwh;
    return `${this.page.number(value, small || Math.round(value * 10) >= 1000 ? 0 : 1)}\u00a0${small ? 'Wh' : 'kWh'}`;
  }

  // --- Drawing -------------------------------------------------------------------

  show() {
    const { insight, words, card } = this.page;
    const { period, key } = this.chosen();
    this.period.show(period, this.nameOf(period));
    const failed = this.missed?.key === key;
    // Today is what the card has; the rest is what was read. After an error the
    // period read before stays, under its own name.
    const data = this.data?.key === key || failed ? this.data : null;
    const view = isToday(period) ? period : data?.period;
    const live = view && isToday(view);
    const unread = live && insight.settled && !insight.day;
    const waiting = live ? !insight.settled : !view && !failed;

    this.showNotes(period, key);
    const notes = [failed, unread, waiting, key, view?.start];
    keep(this.instead, notes, () => [
      failed ? failure(words, {
        what: words(isToday(period) ? 'noBefore' : 'noPeriod', { when: this.nameOf(period) }),
        why: view && view.start !== period.start ? words('stillShown', { when: this.nameOf(view) }) : words('noDayWhy'),
        retry: () => {
          this.missed = null;
          return this.load(period, this.today, key);
        },
      }) : null,
      unread ? failure(words, { what: words('noDay'), why: words('noDayWhy'), retry: () => card.retry() }) : null,
      // Dashes and stripes would say that nothing was recorded.
      waiting ? shapes(words, ['100%', '180px'], ['100%', '180px']) : null,
    ]);
    const hidden = !view || unread || waiting;
    this.drawing.hidden = this.table.hidden = this.course.hidden = hidden;
    if (hidden) return void this.showBox(false);
    // Over a day the house comes first, over more days the course.
    const order = view.kind === 'day' ? 'panels' : 'course';
    if (order !== this.order) {
      this.order = order;
      // The list is long, so it is last: below it nobody would find the chart.
      const top = [this.above, this.course];
      this.content.replaceChildren(...(order === 'panels' ? top : top.reverse()), this.table);
    }
    if (view.kind === 'day') this.showDay(view, data);
    else this.showDays(view, data);
    // Its numbers are those of today.
    this.showBox(isToday(view));
  }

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

  showDay(view, data) {
    const { insight, words, hass, review } = this.page;
    const live = isToday(view);
    const day = live ? insight.day : data.day;
    const kwh = live ? insight.values.kwh : new Map(insight.cells.map((c) => [c.key, day.energy.get(c.power) ?? null]));
    const looks = new Set(live ? review.looks.map((l) => l.cell.key) : []);
    const shown = this.showPanels(view, kwh, looks);

    const { start } = day;
    // Of today the day goes on; its end is that of the local day.
    const end = dayRange(dateIn(start, hass.config?.time_zone), hass.config?.time_zone).to;
    const now = Date.now();
    const hours = hoursOf({ start, end, day, ids: insight.cells.map((c) => c.power).filter(Boolean), now, place: hass.config });
    // From the first to the last hour that delivered, and light hours without a value around them.
    const told = litHours(hours.map((h) => ({ measured: h.measured > 0 || h.missing ? 1 : 0 })));
    const drawn = hours.some((h) => h.measured > 0) ? hours.slice(...told) : [];
    const place = drawn.length ? (now - drawn[0].time) / HOUR : 0;
    const total = shown.total;
    const when = (h) => this.page.clock(h.time);
    this.showCourse({
      title: `${words('dayTitle')} · ${this.nameOf(view)}`,
      total,
      said: total === null ? words('noPast') : words(live ? 'measuredSoFar' : 'measured'),
      items: drawn.map((h) => ({
        key: h.time, label: clockIn(hass, h.time, true), name: when(h), value: h.measured, missing: h.missing,
        says: [when(h), h.measured === null ? words('noData') : words(live && now < h.time + HOUR ? 'measuredSoFar' : 'measured')],
      })),
      now: live && place > 0 && place < drawn.length ? Math.round(place * 12) / 12 : null,
      empty: words('noPast'),
    });
  }

  showDays(view, data) {
    const { insight, words } = this.page;
    const today = this.today;
    const running = view.days.includes(today);
    // Today is not stored yet: it is what the card has.
    const ready = running && insight.settled && Boolean(insight.day);
    const now = ready ? insight.values.kwh : new Map();
    const values = measuredOf(data.answer);
    const live = [...now.values()].filter(isKnown);
    if (live.length) values.set(today, live.reduce((a, b) => a + b, 0));
    else values.delete(today);
    const elapsed = view.days.filter((date) => date < today || (date === today && ready));
    const total = totalOf(elapsed, values);

    const { kwh, days } = panelsOf(data.answer, insight.cells, now);
    this.showPanels(view, kwh, new Set(), days);

    const earlier = data.earlier && measuredOf(data.earlier);
    const said = [words(running ? 'inAllSoFar' : 'inAll')];
    // Its own gaps first, so that they are not taken for those of the time before.
    if (total.days < elapsed.length) said.push(words('daysWithValues', { count: total.days, all: elapsed.length }));
    if (data.past) {
      const then = totalOf(data.past.days, earlier);
      const which = view.kind === 'month' ? 'before30' : view.offset ? 'beforeYear' : 'before12';
      said.push(words(then.sum === null ? `${which}None` : then.days < data.past.days.length ? `${which}Part` : which, {
        value: then.sum === null ? '' : this.amount(then.sum), count: then.days, all: data.past.days.length,
      }));
    }

    const items = view.kind === 'year' ? this.months(view, values, earlier, today) : view.days.map((date) => {
      const value = values.get(date) ?? null;
      const missing = value === null && (date < today || (date === today && ready));
      return {
        key: date,
        label: this.format(view.kind === 'week' ? { weekday: 'short' } : { day: 'numeric' }).format(Date.parse(`${date}T12:00:00Z`)),
        name: this.date(date),
        value,
        missing,
        says: [this.date(date), missing ? words('noData') : value === null ? words('notYet') : date === today ? words('measuredSoFar') : words('measured')],
      };
    });
    this.showCourse({
      title: `${words(view.kind === 'year' ? 'yieldMonths' : 'yieldDays')} · ${this.nameOf(view)}`,
      total: total.sum,
      said: total.sum === null ? words('nothingStored') : said.join(' · '),
      items,
      current: view.kind === 'year' ? (view.offset ? null : today.slice(0, 7)) : today,
      // Beside the last 12 months the 12 before, beside a whole year the year before.
      names: view.kind === 'year' && (view.offset
        ? { full: this.nameOf(view), pale: data.past.start.slice(0, 4) }
        : { full: words('last12'), pale: words('the12Before') }),
      empty: words('nothingStored'),
    });
  }

  /** The months of a year, each as the average of its full days. */
  months(view, values, earlier, today) {
    const { words } = this.page;
    const then = new Map(monthsOf([...earlier.keys()].sort(), earlier, today).map((m) => [m.month, m]));
    return monthsOf(view.days, values, today).map(({ month, dates, sum, days, mean }) => {
      const first = Date.parse(`${dates[0]}T12:00:00Z`);
      const name = this.format({ month: 'long', year: 'numeric' }).format(first);
      const was = then.get(`${Number(month.slice(0, 4)) - 1}${month.slice(4)}`);
      const over = dates.filter((d) => d < today).length;
      return {
        key: month,
        label: this.format({ month: 'short' }).format(first),
        name,
        value: mean,
        before: was?.mean ?? null,
        missing: mean === null && over > 0,
        says: [
          name,
          mean === null ? words(over ? 'noData' : 'noFullDay') : words('perDay'),
          sum === null ? null : words('sumInAll', { value: this.amount(sum) }),
          mean !== null && days < over ? words('daysWithValues', { count: days, all: over }) : null,
          was?.mean === null || was === undefined ? words('yearBeforeNone')
            : words('yearBefore', { value: this.amount(was.mean), sum: this.amount(was.sum) }),
        ],
      };
    });
  }

  /** The big number, the sentence beside it and the bars. A picked bar takes their place. */
  showCourse({ title, total, said, items, now = null, current = null, names = null, empty }) {
    const { words, number } = this.page;
    if (this.courseTitle.textContent !== title) this.courseTitle.textContent = title;
    this.summary = { value: total === null ? '–' : this.amount(total), text: said };
    const drawn = items.some((i) => isKnown(i.value) || isKnown(i.before));
    const { unit, of } = energyUnit(items.flatMap((i) => [i.value, i.before]));
    const most = Math.max(0, ...items.flatMap((i) => [of(i.value) ?? 0, of(i.before) ?? 0]));
    const digits = unit === 'Wh' || most >= 100 ? 0 : 1;
    const write = (value) => number(value, digits);
    this.says = items.map((i) => ({
      key: i.key,
      value: isKnown(i.value) ? `${write(of(i.value))}\u00a0${unit}` : '–',
      text: i.says.filter(Boolean).join(' · '),
    }));
    const picture = {
      entries: items.map((i) => ({
        label: i.label, name: i.name, full: of(i.value), pale: names ? of(i.before) : null, missing: i.missing, current: i.key === current,
      })),
      series: names
        ? { full: { name: names.full }, pale: { name: names.pale, tone: 'other', faded: false } }
        : { full: { name: words('measured') } },
      beside: Boolean(names) && items.some((i) => isKnown(i.before)),
      now,
      unit,
      label: `${title}. ${words('yieldLabel')}`,
    };
    // A day without any value says so once, above.
    keep(this.chart, [picture, drawn, digits], () => {
      if (!drawn) return total === null ? [] : [html('p', { className: 'muted', textContent: empty })];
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
      chart.firstChild.dataset.focus = 'yield-bars';
      return [chart];
    });
    this.showStat();
  }

  showStat() {
    const said = this.says.find((s) => s.key === this.picked) ?? this.summary;
    this.value.textContent = said.value;
    this.text.textContent = said.text;
  }

  /** The house and the list; returns { total } of all panels, null without any value. */
  showPanels(view, kwh, looks, days = new Map()) {
    const { insight, words, number } = this.page;
    const table = tableOf(insight.cells, kwh);
    const sums = table.map((g) => g.total).filter((t) => t !== null);
    // One unit on the house and in the list, or nothing could be compared.
    const { unit, digits, of } = energyUnit(kwh.values());
    const most = Math.max(0, ...days.values());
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
        // With fewer days than others it cannot be compared with them.
        few: value !== null && (days.get(cell.key) ?? most) < most ? words('daysWithValues', { count: days.get(cell.key), all: most }) : null,
      })),
    }));
    keep(this.table, shown, () => shown.map((surface) => this.surface(surface)));
    this.draw(shown, unit, view);
    return { total: sums.length ? sums.reduce((a, b) => a + b, 0) : null };
  }

  draw(shown, unit, view) {
    const { insight, words, hass } = this.page;
    const title = `${words('everyPanel', { unit })} · ${this.nameOf(view)}`;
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
  said(name, { label, amount, share, unknown, look, few }) {
    const { words, number } = this.page;
    return [
      `${name} ${label}: ${unknown ? words('noData') : amount}`,
      share === null ? null : words('ofBest', { value: number(share) }),
      few,
      look ? words('looks') : null,
    ].filter(Boolean).join(', ');
  }

  surface({ name, total, rows }) {
    const { number } = this.page;
    return html('section', { className: 'box' },
      html('div', { className: 'top' }, html('h2', { textContent: name }), html('span', { className: 'value', textContent: total })),
      ...rows.map((panel) => {
        const { key, label, amount, share, unknown, look, few } = panel;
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
          arrow(),
          few ? html('small', { className: 'few', textContent: few }) : null);
        row.dataset.focus = key;
        row.addEventListener('click', () => this.page.card.openCell(key, row));
        return row;
      }));
  }
}
