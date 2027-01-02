// A view of Solar: what was forecast beside what was measured, by day, week,
// month and year, one day ahead at most, and how good the forecast of the last
// 30 days was.

import { within } from './day.js';
import { clockIn } from './format.js';
import { hitsOf, hoursOf, litHours } from './page-course.js';
import { courseIn, dateIn, DayChart, isChosen } from './page-day.js';
import { Course, PagedView } from './page-paged.js';
import { box, empty, failure, keep } from './page-parts.js';
import { dayRange, loadDayOf, measuredOf, totalOf } from './page-periods.js';
import { html, quipped } from './picture.js';

const HOUR = 3_600_000;
const KWH = { unit: 'kWh', digits: 1, of: (value) => value ?? null };

const isKnown = (value) => value !== null && value !== undefined;
const noon = (date) => Date.parse(`${date}T12:00:00Z`);
// Today and tomorrow are drawn from what the page has, the rest from what was read.
const isLive = (period) => period.kind === 'day' && period.offset >= 0;

export class ForecastTab extends PagedView {
  constructor(page) {
    super(page);
    this.charts = { today: new DayChart('today'), tomorrow: new DayChart('tomorrow') };
    this.boxes = { today: html('div'), tomorrow: html('div') };
    this.course = new Course(page, 'forecast-bars');
    this.lines = html('div', { className: 'stack notes' });
    this.main = html('div', { className: 'of-period' }, this.boxes.today, this.boxes.tomorrow, this.course.root, this.lines);
    this.hits = html('div', { className: 'accuracy' });
    this.noSource = html('div');
    this.root = html('div', { className: 'stack' }, this.noSource, this.note, this.instead, html('div', { className: 'forecast' }, this.main, this.hits));
  }

  get ahead() {
    return isChosen(this.page);
  }

  go(kind, offset) {
    this.course.picked = null;
    super.go(kind, offset);
  }

  async read(period, today, history) {
    const { hass, insight } = this.page;
    if (period.kind === 'day') {
      if (period.offset >= 0) return { answer: await history() };
      const ids = insight.cells.map((c) => c.power).filter(Boolean);
      const [answer, day] = await Promise.all([history(period.start, period.start), within(loadDayOf(hass, ids, period.start))]);
      return { answer, day };
    }
    return { answer: await history(period.start, period.end < today ? period.end : today) };
  }

  show() {
    const { words, admin, go, plantId, score, failed: unread } = this.page;
    const chosen = isChosen(this.page);
    keep(this.noSource, [chosen, admin], () => (chosen ? [] : [
      empty(words(admin ? 'noSource' : 'noSourceAsk'), admin ? go(this.page.address('setup', plantId, 'weather'), words('chooseSource'), 'source', 'button main') : null)]));

    const { period, today, key } = this.chosen();
    this.period.show(period, this.nameOf(period));
    const failed = this.missed?.key === key;
    // After an error the period read before stays, under its own name.
    const data = this.data?.key === key || failed ? this.data : null;
    const view = isLive(period) ? period : data?.period;
    this.showNotes(period, key);
    keep(this.instead, [failed, key, view?.start, Boolean(view)], () => [
      failed ? this.failed(period, today, key, view) : null,
      view || failed ? null : this.shapes(),
    ]);

    const live = view && isLive(view) ? (view.offset ? 'tomorrow' : 'today') : null;
    for (const name of ['today', 'tomorrow']) {
      this.boxes[name].hidden = live !== name;
      if (live === name) this.day(name);
    }
    this.course.root.hidden = !view || Boolean(live);
    let said = [];
    if (view && !live) said = view.kind === 'day' ? this.showPast(view, data, chosen) : this.showDays(view, data, chosen);
    else if (live === 'tomorrow') said = ['noBeyond'];
    this.showLines(said);

    if (chosen && score) this.fillHits(hitsOf(score));
    else {
      keep(this.hits, [chosen, unread], () => (!chosen || !unread ? [] : [box(words('hits'),
        failure(words, { what: words('noScore'), why: unread, retry: () => this.page.refresh() }))]));
    }
  }

  /** Today or tomorrow, as on the first tab. */
  day(name) {
    const { page } = this;
    const { words, insight } = page;
    const chart = this.charts[name];
    chart.update(page);
    const state = [chart.model.entries.length > 0, insight.settled, Boolean(insight.day)];
    keep(this.boxes[name], state, () => [box(words(name), ...courseIn(page, name, chart))]);
  }

  /** The sentences below the chart. */
  showLines(said) {
    const { words } = this.page;
    this.lines.hidden = !said.length;
    keep(this.lines, said, () => said.map((name) => html('p', { className: 'muted small', textContent: words(name) })));
  }

  /** A day that is over, by the hour; returns the sentences below it. */
  showPast(view, { answer, day }, chosen) {
    const { insight, words, hass, clock } = this.page;
    const stored = answer?.days?.[0];
    const again = chosen && Boolean(stored?.recalculated);
    const forecast = chosen && isKnown(stored?.forecast) ? stored.forecast / 1000 : null;
    const values = insight.cells.map((c) => day.energy.get(c.power)).filter(isKnown);
    const total = values.length ? values.reduce((a, b) => a + b, 0) : null;

    const end = dayRange(dateIn(day.start, hass.config?.time_zone), hass.config?.time_zone).to;
    const hours = hoursOf({
      start: day.start, end, day, ids: insight.cells.map((c) => c.power).filter(Boolean),
      evening: chosen ? answer?.hours?.forecast : null, place: hass.config,
    });
    // From the first to the last hour with energy, and light hours without a value around them.
    const lit = litHours(hours.map((h) => ({ measured: h.measured > 0 || h.missing ? 1 : 0, evening: h.evening })));
    const drawn = hours.some((h) => h.measured > 0 || h.evening > 0) ? hours.slice(...lit) : [];
    const called = words(again ? 'recalculatedForecast' : 'eveningForecast');
    const items = drawn.map((h) => ({
      key: h.time, label: clockIn(hass, h.time, true), name: clock(h.time),
      value: h.measured, before: h.evening, missing: h.missing, again: again && h.evening !== null,
      says: [
        clock(h.time), words(h.measured === null ? 'noData' : 'measured'),
        h.evening === null ? null : `${called} ${this.page.number(h.evening, 1)}\u00a0kWh`,
      ],
    }));

    const text = total === null ? words('noPast')
      : !chosen ? words('measured')
        : forecast === null ? words('dayNoForecast')
          : words(again ? 'dayAgain' : 'dayForecast', { value: this.amount(forecast) });
    const title = `${words('dayTitle')} · ${this.nameOf(view)}`;
    this.course.show({
      title, items, unit: KWH, numbers: false, instead: true,
      summary: { total, value: total === null ? '–' : this.amount(total), text },
      series: { full: { name: words('measured') }, ...(chosen ? { pale: { name: words('eveningForecast') } } : {}) },
      beside: chosen,
      label: `${title}. ${words('forecastLabel')}`,
      empty: words('noPast'),
    });
    return items.some((i) => i.again) ? ['recalculatedNote'] : [];
  }

  /** Week, month or year; returns the sentences below it. */
  showDays(view, { answer }, chosen) {
    const { insight, words } = this.page;
    const today = this.today;
    // Today is not stored yet: it is what the card has.
    const ready = view.days.includes(today) && insight.settled && Boolean(insight.day);
    const values = measuredOf(answer);
    const live = ready ? [...insight.values.kwh.values()].filter(isKnown) : [];
    if (live.length) values.set(today, live.reduce((a, b) => a + b, 0));
    else values.delete(today);

    const forecasts = new Map();
    const again = new Set();
    for (const { day, forecast, recalculated } of chosen ? answer?.days ?? [] : []) {
      // The evening before of a day to come is not over.
      if (!isKnown(forecast) || day > today) continue;
      forecasts.set(day, forecast / 1000);
      if (recalculated) again.add(day);
    }

    const year = view.kind === 'year';
    const items = year ? this.months(view, values, forecasts, again, today, chosen) : view.days.map((date) => {
      const value = values.get(date) ?? null;
      const forecast = forecasts.get(date) ?? null;
      const missing = value === null && (date < today || (date === today && ready));
      const state = missing ? 'noData' : value === null ? 'notYet' : date === today ? 'measuredSoFar' : 'measured';
      return {
        key: date,
        label: this.format(view.kind === 'week' ? { weekday: 'short' } : { day: 'numeric' }).format(noon(date)),
        name: this.date(date),
        value, before: forecast, missing, again: again.has(date),
        says: [
          this.date(date), words(state),
          forecast === null ? (chosen && date <= today ? words('noForecastThen') : null)
            : `${words(again.has(date) ? 'recalculatedForecast' : 'eveningForecast')} ${this.amount(forecast)}`,
        ],
      };
    });

    const title = `${words(!chosen ? (year ? 'yieldMonths' : 'yieldDays') : year ? 'forecastMonths' : 'forecastDays')} · ${this.nameOf(view)}`;
    this.course.show({
      title, items,
      summary: this.summed(view, values, forecasts, today, ready, chosen),
      series: { full: { name: words('measured') }, ...(chosen ? { pale: { name: words('eveningForecast') } } : {}) },
      beside: chosen,
      instead: true,
      current: year ? (view.offset ? null : today.slice(0, 7)) : today,
      // Above two bars nobody would know of which one a number is.
      numbers: !chosen,
      label: `${title}. ${words('forecastLabel')}`,
      empty: words('nothingStored'),
    });
    return [
      chosen && !year && view.days.includes(today) ? 'todayNote' : null,
      chosen && !view.offset ? 'noBeyond' : null,
      items.some((i) => i.again) ? 'recalculatedNote' : null,
    ].filter(Boolean);
  }

  /** The number above the chart: both sides over the same full days. */
  summed(view, values, forecasts, today, ready, chosen) {
    const { words } = this.page;
    const say = (total, text) => ({ total, value: total === null ? '–' : this.amount(total), text });
    if (!chosen) {
      const total = totalOf(view.days.filter((d) => d < today || (d === today && ready)), values).sum;
      return say(total, total === null ? words('nothingStored') : words(view.days.includes(today) ? 'inAllSoFar' : 'inAll'));
    }
    const both = view.days.filter((d) => d < today && values.has(d) && forecasts.has(d));
    if (!both.length) return { ...say(null, words('noPair')), total: 0 };
    return say(totalOf(both, values).sum, words(both.length === 1 ? 'againstOne' : 'against', {
      value: this.amount(totalOf(both, forecasts).sum), count: both.length,
    }));
  }

  /**
   * The months of a year, each as the average per day of the full days that
   * have both. A month without any forecast shows what was measured alone.
   */
  months(view, values, forecasts, again, today, chosen) {
    const { words } = this.page;
    const months = [...new Set(view.days.map((d) => d.slice(0, 7)))];
    return months.map((month) => {
      const over = view.days.filter((d) => d.startsWith(month) && d < today);
      const both = over.filter((d) => values.has(d) && forecasts.has(d));
      const measured = both.length ? both : over.filter((d) => values.has(d));
      const value = totalOf(measured, values).mean;
      const said = both.length || value === null ? over.filter((d) => forecasts.has(d) && (!both.length || values.has(d))) : [];
      const forecast = totalOf(said, forecasts).mean;
      const first = noon(`${month}-01`);
      const name = this.format({ month: 'long', year: 'numeric' }).format(first);
      const marked = said.some((d) => again.has(d));
      return {
        key: month,
        label: this.format({ month: 'short' }).format(first),
        name,
        value,
        before: forecast,
        missing: value === null && over.length > 0,
        again: marked,
        says: [
          name,
          words(value !== null || forecast !== null ? 'perDay' : over.length ? 'noData' : 'noFullDay'),
          forecast === null ? (chosen && value !== null ? words('noForecastThen') : null)
            : words('forecastPerDay', { value: this.amount(forecast) }),
          both.length && both.length < over.length ? words('withForecast', { count: both.length, all: over.length }) : null,
          marked ? words('recalculated') : null,
        ],
      };
    });
  }

  /** How good the forecast was: always the last 30 days, whatever is chosen. */
  fillHits({ window, counted, close, far, throttled, incomplete, error, leans, bias }) {
    const { words, number, quips } = this.page;
    const days = (count) => words(count === 1 ? 'oneDay' : 'someDays', { count: number(count) });
    // One decimal as the sensor has it, then written without one as it is shown.
    const percent = (value) => number(Math.round(Math.abs(value) * 1000) / 10);
    const why = [[throttled, 'outCurtailed'], [incomplete, 'outMissing']].filter(([n]) => n)
      .map(([n, key]) => `${number(n)}: ${words(key)}`).join('\n');
    const facts = [
      ...(counted ? [['close', days(close)], ['far', days(far)]] : []),
      ...(throttled + incomplete ? [['leftOut', days(throttled + incomplete), why]] : []),
      ...(leans === null ? [] : [['leaning', `${bias < 0 ? '−' : '+'}${percent(bias)}\u00a0%`,
        words({ high: 'leansHigh', low: 'leansLow', even: 'leansEven' }[leans])]]),
    ];
    const off = error === null ? null : `${percent(error)}\u00a0%`;
    const quip = quips && far > 0 ? words('quipFog') : null;
    keep(this.hits, [window, counted, off, facts, quip], () => [html('section', { className: 'box' },
      quipped(html('h2', { textContent: words('hits') }), quip),
      html('p', { className: 'muted small', textContent: words('hitsText', { count: window }) }),
      off === null ? null : html('p', { className: 'stat' },
        html('b', { className: 'number', textContent: off }), html('span', { className: 'say', textContent: words('errorText') })),
      counted ? null : html('p', { textContent: words('nobodyCounted') }),
      html('dl', {}, ...facts.map(([name, value, text]) => html('div', {},
        html('dt', {}, html('span', { textContent: words(name) }), text ? html('small', { textContent: text }) : null),
        html('dd', { textContent: value })))))]);
  }
}
