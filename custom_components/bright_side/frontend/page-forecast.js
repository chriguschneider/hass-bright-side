// The third tab: today and tomorrow, measured next to expected, and how good
// the forecast of the last days was.

import { numberOf } from './day.js';
import { clockIn } from './format.js';
import { courseOf, curveOf, hitsOf } from './page-course.js';
import { box, Chart, empty, keep, SETTINGS, topOf } from './page-parts.js';
import { html } from './picture.js';

const HOUR = 3_600_000;

export class ForecastTab {
  constructor(page) {
    this.page = page;
    this.charts = { today: new Chart(), tomorrow: new Chart(), hits: new Chart() };
    this.boxes = {};
    for (const name of ['today', 'tomorrow']) {
      const [sums, none] = [html('p', { className: 'muted' }), html('p')];
      this.boxes[name] = { sums, none, root: box(page.words(name), sums, none, this.charts[name].root) };
    }
    this.days = html('div', { className: 'two' }, this.boxes.today.root, this.boxes.tomorrow.root);
    this.hits = html('div');
    this.noSource = html('div');
    this.root = html('div', { className: 'stack' }, this.noSource, this.days, this.hits);
  }

  update() {
    const { insight, words, admin, go, hass, score, info } = this.page;
    const { forecast } = insight.plant;
    const chosen = Boolean(info?.forecast ?? forecast.today);
    keep(this.noSource, [chosen, admin], () => (chosen ? [] : [
      empty(words(admin ? 'noSource' : 'noSourceAsk'), admin ? go(SETTINGS, words('openSettings'), 'settings') : null)]));
    const ids = insight.cells.map((c) => c.power).filter(Boolean);
    const watts = (id) => curveOf(hass.states[id]?.attributes?.watts);
    const courses = {
      today: courseOf(watts(forecast.today), insight.day, ids),
      tomorrow: courseOf(watts(forecast.tomorrow)),
    };
    // One scale for both, so that they can be compared.
    const top = topOf(Math.max(...Object.values(courses).flat().map((s) => Math.max(s.measured ?? 0, s.expected ?? 0)), 0));
    const sum = (id, key) => {
      const value = id ? numberOf(hass.states[id]) : null;
      return value === null ? null : words(key, { value: this.page.number(value, 1) });
    };
    const { delivered, over } = insight.values;
    const measured = delivered === null ? null
      : words(over ? 'measuredAll' : 'soFar', { value: this.page.number(delivered, 1) });
    this.day('today', courses.today, top, [measured, sum(forecast.today, 'expectedAll')]);
    this.boxes.tomorrow.root.hidden = !chosen;
    this.day('tomorrow', courses.tomorrow, top, [sum(forecast.tomorrow, 'expectedAll')]);
    if (chosen && score) this.fillHits(hitsOf(score));
    else keep(this.hits, null, () => []);
  }

  day(name, slots, top, sums) {
    const { words, clock, number, insight } = this.page;
    const each = slots.length > 12 * 4 ? 3 : 2;
    const ticks = slots.flatMap(({ time }, i) => {
      const hours = Math.round((time - slots[0].time) / HOUR);
      return i % 4 === 0 && hours % each === 0 && i < slots.length - 2 ? [[i, clockIn(this.page.hass, time, true)]] : [];
    });
    const { sums: line, none } = this.boxes[name];
    line.textContent = sums.filter(Boolean).join(' · ');
    none.textContent = slots.length ? '' : words(name !== 'today' ? 'noCurve' : insight.day || !insight.settled ? 'noChart' : 'noDay');
    none.hidden = Boolean(slots.length);
    this.charts[name].root.hidden = !slots.length;
    if (!slots.length) return;
    this.charts[name].update({
      slots: slots.map(({ time, ...values }) => ({ ...values, name: clock(time), note: null })),
      top, ticks, unit: 'W', joined: true, write: (v) => number(v),
      names: { measured: words('measured'), expected: words('expected') },
      label: `${words(name)}: ${words('courseLabel')}`,
    });
  }

  fillHits({ window, counted, throttled, incomplete, error, leans, bias, days }) {
    const { words, number, hass } = this.page;
    const percent = (value) => number(Math.abs(value) * 100);
    const left = [[throttled, 'outCurtailed'], [incomplete, 'outMissing']].filter(([n]) => n);
    const facts = [
      ['counted', words('countedOf', { count: counted, all: window }), ''],
      ...(error === null ? [] : [['error', `${percent(error)} %`, words('errorText')]]),
      ...(leans === null ? [] : [['leaning', `${bias < 0 ? '−' : '+'}${percent(bias)} %`,
        words({ high: 'leansHigh', low: 'leansLow', even: 'leansEven' }[leans])]]),
      ['leftOut', number(throttled + incomplete), left.map(([n, key]) => `${number(n)}: ${words(key)}`).join('\n')],
    ];
    keep(this.hits, [facts, counted > 0], () => [box(words('hits'),
      html('p', { className: 'muted', textContent: words('hitsText', { count: window }) }),
      html('dl', { className: 'facts' }, ...facts.map(([name, value, text]) =>
        html('div', {}, html('dt', { textContent: words(name) }), html('dd', {}, html('b', { textContent: value }), html('span', { textContent: text }))))),
      counted ? this.charts.hits.root : html('p', { textContent: words('nobodyCounted') }))]);
    if (!counted) return;
    const date = new Intl.DateTimeFormat(hass.locale?.language, { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const slots = days.map(({ day, left_out: why, forecast, measured }) => ({
      name: date.format(new Date(`${day}T12:00:00Z`)), measured, expected: forecast,
      note: why ? words(why === 'curtailed' ? 'outCurtailed' : 'outMissing') : null,
    }));
    this.charts.hits.update({
      slots, top: topOf(Math.max(...slots.map((s) => Math.max(s.measured ?? 0, s.expected ?? 0)))), unit: 'kWh', joined: false,
      ticks: slots.flatMap(({ name }, i) => (i % Math.ceil(slots.length / 5) === 0 ? [[i, name]] : [])),
      write: (v) => number(v, 1),
      names: { measured: words('measured'), expected: words('expected'), note: words('leftOut') },
      label: words('hitsLabel'),
    });
  }
}
