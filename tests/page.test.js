// The page in the sidebar, in Node: the verdict, the periods, the charts, the
// maps of the shade, its texts, and whose arrangement is drawn.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSidePage, isPadded, placeOf as addressOf } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { placeOf, slotOf, topOf } from '../custom_components/bright_side/frontend/chart.js';
import { curveOf, midnight } from '../custom_components/bright_side/frontend/day.js';
import { arrangedConfig, isArranged, withoutArrangement, withoutGone } from '../custom_components/bright_side/frontend/config.js';
import { courseIn, dateIn, DayChart, dayModel, isChosen } from '../custom_components/bright_side/frontend/page-day.js';
import { HistoryArea } from '../custom_components/bright_side/frontend/page-history.js';
import { ForecastTab } from '../custom_components/bright_side/frontend/page-forecast.js';
import { PanelsTab } from '../custom_components/bright_side/frontend/page-panels.js';
import { hitsOf, hoursOf, litHours } from '../custom_components/bright_side/frontend/page-course.js';
import { dayOfRows, dayRange, loadDayOf, measuredOf, monthsOf, panelsOf, tableOf, totalOf } from '../custom_components/bright_side/frontend/page-periods.js';
import { reviewOf, verdictOf } from '../custom_components/bright_side/frontend/page-review.js';
import { frameOf, lettersOf, mapOf, reachOf, summaryOf } from '../custom_components/bright_side/frontend/page-sky.js';
import { PAGE_STYLE } from '../custom_components/bright_side/frontend/page-style.js';
import { SolarTab, VIEWS } from '../custom_components/bright_side/frontend/page-solar.js';
import { PAGE_LANGUAGES, pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { TodayTab } from '../custom_components/bright_side/frontend/page-today.js';
import { LANGUAGES } from '../custom_components/bright_side/frontend/text.js';
import { blockedAt, cellsOf } from '../custom_components/bright_side/frontend/values.js';
import { count, EAST_WEST, GABLE, STRINGS } from './card_plants.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const MINUTE = 60_000;
const PLACE = { latitude: 51.5, longitude: 0 };
const START = Date.UTC(2026, 5, 12);
const cells = cellsOf(GABLE);
const key = (surface, label) => JSON.stringify([surface, label]);

/** What the card knows of a day until `hour`; `watts(cell)` is what a panel delivers, null for no value. */
function insight(hour, watts = () => 200, { of = cells, up = true, over = false, live = true } = {}) {
  const series = Object.fromEntries(of.map((c) => [c.power, Array.from({ length: hour * 12 }, () => watts(c))]));
  return {
    cells: of,
    day: { start: START, steps: hour * 12, series },
    values: {
      time: START + hour * 60 * MINUTE, up, over,
      watts: new Map(of.map((c) => [c.key, live ? watts(c) : null])),
    },
  };
}
/** An answer of `bright_side/page`: eleven panels, all of them judged. */
const answer = (more) => ({ needs: [], compared: 11, total: 11, ...more });
const weakPanel = { surface: 'south_roof', panel: '1.2', kind: 'weak', days: null, loss: 0.62 };
const deadPanel = { surface: 'garage', panel: '1', kind: 'nothing', days: 4, loss: null };

describe('the texts', () => {
  it('keep a number and its unit together', () => {
    const apart = /\} (W|kWh|%|min|h|Min\.|Std\.)(?![\p{L}/²])/u;
    const texts = [...Object.entries(LANGUAGES), ...Object.entries(PAGE_LANGUAGES)]
      .flatMap(([language, words]) => Object.entries(words).map(([key, text]) => [`${language}.${key}`, text]))
      .filter(([, text]) => typeof text === 'string');
    expect(texts.length).toBeGreaterThan(100);
    expect(texts.filter(([, text]) => apart.test(text)).map(([key]) => key)).toEqual([]);
  });
});

describe('the verdict', () => {
  const noon = insight(12);
  const review = (info, data = noon) => reviewOf(data, info, PLACE);
  const status = (info, { data = noon, ...state } = {}) => verdictOf(review(info, data), data.values, { info, ...state });
  const learned = { panels: [{ surface: 'south_roof', panel: '1.1', blocked: { '18/5': 0 } }] };
  const unlearned = { panels: [{ surface: 'south_roof', panel: '1.1', blocked: {} }] };

  it('says that all run well when the integration lists nobody, whatever this hour looks like', () => {
    const cloudy = insight(12, (c) => (c.key === key('south_roof', '1.2') ? 40 : 200));
    expect(review(answer(), cloudy)).toMatchObject({ total: 11, compared: 11, good: 11, reports: 11, looks: [] });
    expect(status(answer(), { data: cloudy, shading: learned })).toEqual(
      { state: 'ok', title: ['allWell', { count: 11 }], text: [['nobodyWeak']], quip: 'quipAll' });
  });

  it('lists what the integration lists, and leaves a panel it does not know', () => {
    const gone = { ...deadPanel, panel: '9' };
    const result = review(answer({ needs: [deadPanel, weakPanel, gone] }));
    expect(result.looks).toMatchObject([
      { cell: { key: key('garage', '1') }, kind: 'nothing', days: 4 },
      { cell: { key: key('south_roof', '1.2') }, kind: 'weak', loss: 0.62 },
    ]);
    expect(status(answer({ needs: [deadPanel, weakPanel] }), { shading: unlearned })).toEqual({
      state: 'notice', title: ['someWell', { good: 9, count: 11 }], text: [['manyLook', { count: 2 }]], quip: null,
    });
    // Before the sun: somebody is needed, also after sunset.
    expect(status(answer({ needs: [weakPanel] }), { data: insight(23, () => 0, { up: false, over: true }) }).title[0]).toBe('someWell');
  });

  it('condemns no panel that nobody could judge', () => {
    expect(status(answer({ needs: [weakPanel], compared: 1 })))
      .toMatchObject({ state: 'notice', title: ['oneLooks', { count: 1 }], text: [] });
  });

  it('does not say that all run well of a panel that is set aside for a reason', () => {
    expect(status(answer({ compared: 10 }))).toEqual({
      state: 'ok', title: ['allComparedWell', { count: 10 }], text: [['notJudged', { count: 1 }]], quip: null,
    });
  });

  it('has no verdict before three days count, nor of an integration without `needs`', () => {
    const none = { state: 'unknown', title: ['noVerdictYet'], text: [['threeDays']], quip: null };
    expect(status(answer({ compared: 0 }), { shading: unlearned })).toEqual(none);
    const old = { plants: [], no_humour: false };
    expect(review(old)).toMatchObject({ total: 11, compared: 0, looks: [] });
    expect(status(old)).toEqual(none);
    expect(verdictOf(review(undefined), noon.values, { failed: 'no answer' })).toMatchObject({ text: [['notChecked']] });
    expect(verdictOf(review(undefined), noon.values)).toMatchObject({ title: ['checking'] });
  });

  it('says that the sun has set, and what it knows beside it', () => {
    const dusk = insight(23, () => 0, { up: false, over: true });
    expect(status(answer(), { data: dusk, shading: unlearned })).toEqual(
      { state: 'ok', title: ['sunHasSet'], text: [['allWell', { count: 11 }]], quip: 'quipSunSet' });
    expect(status(answer({ compared: 0 }), { data: dusk }))
      .toMatchObject({ state: 'unknown', title: ['sunHasSet'], text: [['noVerdictYet'], ['threeDays']] });
  });

  it('says that no shade is learned yet, once the map was read', () => {
    expect(status(answer(), { shading: unlearned })).toEqual(
      { state: 'unknown', title: ['noShadeYet'], text: [['shadeTakes']], quip: 'quipShade' });
    expect(status(answer(), { shading: null }).title[0]).toBe('allWell');
  });

  it('has no verdict, and no box, for a single panel', () => {
    const one = insight(12, () => 200, { of: cellsOf(STRINGS) });
    const info = answer({ compared: 0, total: 0 });
    expect(status(info, { data: one, shading: learned })).toBeNull();
    expect(status({ no_humour: false }, { data: one })).toBeNull();
  });

  it('has a problem when all sensors are gone in full sun', () => {
    const data = insight(12, () => 200, { live: false });
    expect(review(answer(), data)).toMatchObject({ reports: 0, mute: true });
    expect(status(answer(), { data })).toMatchObject({ state: 'problem', title: ['noValues'] });
    // At dusk the inverters go to sleep, and that is no fault.
    expect(review(answer(), insight(20, () => 200, { live: false }))).toMatchObject({ reports: 11, mute: false });
  });

  it('does not judge before the day was read, nor without a connection', () => {
    expect(status(answer(), { settled: false })).toMatchObject({ state: 'unknown', title: ['checking'] });
    expect(status(answer(), { missing: true })).toMatchObject({ title: ['noAnswer'] });
    expect(status(answer(), { offline: '12:00' })).toMatchObject({ state: 'unknown', title: ['offlineTitle', { time: '12:00' }] });
  });
});

describe('what can be done about a panel', () => {
  beforeEach(() => {
    fakeDom(vi);
    vi.stubGlobal('CSS', { escape: String });
  });
  afterEach(() => vi.unstubAllGlobals());

  const [dead, weak] = [{ ...deadPanel }, { ...weakPanel }];
  /** The first tab of a page whose integration lists two panels. */
  function first({ admin = true, may = false, callWS = vi.fn(async () => ({ until: '2026-06-19' })), language = 'en' } = {}) {
    const page = new BrightSidePage();
    const card = { mayAccept: () => may, question: () => null, correct: vi.fn(async () => ({ ok: true, text: 'Stored.' })), highlight: vi.fn() };
    Object.assign(page, {
      card, words: pageTextFor(language), number: String, info: answer({ needs: [dead, weak] }),
      _hass: { user: { is_admin: admin }, callWS, language, locale: { language } }, showPanel: vi.fn(),
    });
    const data = { ...insight(12), plant: { entry_id: 'plant' }, settled: true };
    const tab = new TodayTab(page);
    Object.defineProperty(page, 'insight', { value: data });
    page.update = () => {
      page.review = page.judge(data);
      tab.fillLooks(page.review.looks);
    };
    page.update();
    const rows = () => (tab.looks.children[0]?.children ?? []).filter((c) => c.className === 'row look');
    const focus = (row) => rows()[row]?.children.at(-1).children[0].dataset.focus;
    // The fake page finds nothing by itself.
    tab.looks.querySelector = (selector) => rows().flatMap((r) => r.children.at(-1).children).find((b) => selector.includes('show') && b.dataset.focus.startsWith('show'));
    return { page, tab, card, rows, focus, callWS };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it('is in its row, with what to check', () => {
    const { tab, rows } = first({ may: true });
    expect(rows()[0].said).toContain('Garage 1 has delivered nothing for 4 days');
    expect(rows()[0].said).toContain('Check the plug');
    expect(rows()[1].said).toContain('has been weak for days');
    expect(rows()[1].said).toContain('62\u00a0% is missing');
    expect(rows()[0].said).not.toContain('Normal shade');
    expect(rows()[1].said).toContain('Normal shade');
    expect(tab.looks.said).not.toContain('If you know');
  });

  it('asks again in a week: the row goes, a line says until when, and the focus goes on', async () => {
    const { page, tab, rows, callWS } = first();
    rows()[0].press('Ask again in a week');
    await settle();
    expect(callWS).toHaveBeenCalledWith({ type: 'bright_side/attention/later', entry_id: 'plant', surface: 'garage', panel: '1' });
    expect(rows()).toHaveLength(1);
    expect(page.info).toMatchObject({ compared: 10, total: 11 });
    expect(tab.note.said).toContain('Garage 1: Not listed again before Friday');
    expect(FakeElement.focused.dataset.focus).toBe(`show ${key('south_roof', '1.2')}`);
    rows()[0].press('Ask again in a week');
    await settle();
    expect(rows()).toHaveLength(0);
    expect(FakeElement.focused).toBe(tab.note);
  });

  it('keeps the row and says why when that fails', async () => {
    const { tab, rows } = first({ callWS: vi.fn(async () => Promise.reject(new Error('No such panel'))) });
    rows()[0].press('Ask again in a week');
    await settle();
    expect(rows()).toHaveLength(2);
    expect(tab.note.said).toContain('No such panel');
  });

  it('is not offered to others', () => {
    const { tab } = first({ admin: false });
    expect(tab.looks.said).not.toContain('Ask again');
    expect(tab.looks.said).toContain('Show panel');
  });

  it('takes a panel away whose shade was called normal', async () => {
    const { tab, rows, card, callWS } = first({ may: true });
    rows()[1].press('Normal shade');
    await settle();
    expect(card.correct).toHaveBeenCalledWith(expect.objectContaining({ label: '1.2' }), 'accept');
    expect(callWS).toHaveBeenCalledWith(expect.objectContaining({ type: 'bright_side/attention/later', panel: '1.2' }));
    expect(rows()).toHaveLength(1);
    expect(tab.note.said).toContain('1.2: Stored.');
  });

  it('leads to the panel under Yield', () => {
    const { page, rows } = first();
    rows()[1].press('Show panel');
    expect(page.showPanel).toHaveBeenCalledWith(key('south_roof', '1.2'));
    const other = Object.assign(new BrightSidePage(), { navigate: vi.fn(), _route: { prefix: '/bright-side' }, plantId: 'abc' });
    other.showPanel('a');
    expect([other.wanted, other.navigate.mock.calls]).toEqual(['a', [['/bright-side/solar/abc']]]);
  });
});

describe('the periods', () => {
  const HOUR = 60 * MINUTE;

  it('are whole local days, also when the clocks change and far from Greenwich', () => {
    const iso = ({ from, to }) => [new Date(from).toISOString(), new Date(to).toISOString()];
    expect(iso(dayRange('2026-03-29', 'Europe/London'))).toEqual(['2026-03-29T00:00:00.000Z', '2026-03-29T23:00:00.000Z']);
    expect(iso(dayRange('2026-06-12', 'Pacific/Kiritimati'))).toEqual(['2026-06-11T10:00:00.000Z', '2026-06-12T10:00:00.000Z']);
    expect(iso(dayRange('2026-06-12', 'Pacific/Pago_Pago'))).toEqual(['2026-06-12T11:00:00.000Z', '2026-06-13T11:00:00.000Z']);
  });

  it('read a past day from its hourly means, a panel without any as unknown', () => {
    const from = START;
    const rows = { a: [{ start: from + 12 * HOUR, mean: 500 }, { start: from + 13 * HOUR, mean: 250 }, { start: from + 23 * HOUR, mean: 0 }] };
    const day = dayOfRows(rows, ['a', 'b'], { from, to: from + 24 * HOUR });
    expect(day).toMatchObject({ start: from, steps: 288 });
    expect(day.energy.get('a')).toBeCloseTo(0.75);
    expect(day.energy.get('b')).toBeNull();
    expect(day.series.a.slice(12 * 12, 12 * 12 + 2)).toEqual([500, 500]);
    expect(day.series.a[11 * 12]).toBeNull();
  });

  it('ask the recorder once for a past day, and again after an error or an empty answer', async () => {
    const row = { x: [{ start: Date.UTC(2026, 5, 10, 12), mean: 5 }] };
    const callWS = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce({}).mockResolvedValue(row);
    const hass = { callWS, config: { time_zone: 'UTC' } };
    await expect(loadDayOf(hass, ['x'], '2026-06-10')).rejects.toThrow('busy');
    await loadDayOf(hass, ['x'], '2026-06-10');
    await loadDayOf(hass, ['x'], '2026-06-10');
    await loadDayOf(hass, ['x'], '2026-06-10');
    expect(callWS).toHaveBeenCalledTimes(3);
  });

  /** An invented answer: `wh(date)` is what a day brought, null for a day without a value. */
  const answer = (from, to, wh) => {
    const days = [];
    for (let time = Date.parse(from); time <= Date.parse(to); time += 24 * HOUR) {
      const day = new Date(time).toISOString().slice(0, 10);
      days.push({ day, measured: wh(day) });
    }
    return { days };
  };
  const dates = (a) => a.days.map((d) => d.day);

  it.each([
    ['a week', '2026-06-08', '2026-06-14', ['2026-06-10'], 6],
    ['a month', '2026-06-01', '2026-06-30', ['2026-06-01', '2026-06-15', '2026-06-30'], 27],
    ['a year', '2026-01-01', '2026-12-31', ['2026-01-01', '2026-07-04'], 363],
  ])('add up %s, and count a missing day as nothing', (_, from, to, gaps, days) => {
    const data = answer(from, to, (day) => (gaps.includes(day) ? null : 2000));
    const total = totalOf(dates(data), measuredOf(data));
    expect(total).toEqual({ sum: 2 * days, days, mean: 2 });
  });

  it('say nothing, and not 0, of days without any value', () => {
    const data = answer('2026-06-01', '2026-06-07', () => null);
    expect(totalOf(dates(data), measuredOf(data))).toEqual({ sum: null, days: 0, mean: null });
    expect(monthsOf(dates(data), measuredOf(data), '2026-07-01')).toMatchObject([{ month: '2026-06', sum: null, mean: null, days: 0 }]);
  });

  it('average per full day, so that the running month compares', () => {
    // Today is the 10th: it brought a little so far.
    const data = answer('2026-05-01', '2026-06-10', (day) => (day === '2026-06-10' ? 500 : ['2026-05-03', '2026-05-04', '2026-05-05'].includes(day) ? null : 3000));
    const [may, june] = monthsOf(dates(data), measuredOf(data), '2026-06-10');
    expect(may).toMatchObject({ sum: 84, days: 28, mean: 3 });
    expect(june).toMatchObject({ sum: 27.5, days: 9, mean: 3 });
    // The first of a month has no full day yet.
    expect(monthsOf(['2026-07-01'], new Map([['2026-07-01', 1]]), '2026-07-01')).toMatchObject([{ sum: 1, mean: null, days: 0 }]);
  });

  it('add what today brought to the stored energy of every panel', () => {
    const [a, b, c] = cells;
    const stored = { panels: [{ surface: a.surface.id, panel: a.label, wh: 1500, days: 3 }, { surface: b.surface.id, panel: b.label, wh: 900, days: 2 }] };
    const { kwh, days } = panelsOf(stored, [a, b, c], new Map([[a.key, 0.5], [c.key, null]]));
    expect([...kwh.values()]).toEqual([2, 0.9, null]);
    expect([...days.values()]).toEqual([4, 2, 0]);
  });

  it('compare the panels of one surface with each other', () => {
    const kwh = new Map([[key('north_roof', '1.1'), 1], [key('north_roof', '1.2'), 2]]);
    const north = tableOf(cells, kwh).find((g) => g.surface.id === 'north_roof');
    expect(north.total).toBe(3);
    expect(north.rows.map((r) => r.share)).toEqual([0.5, 1]);
    const dawn = new Map([...kwh].map(([k, v]) => [k, v / 100]));
    expect(tableOf(cells, dawn).find((g) => g.surface.id === 'north_roof').rows.map((r) => r.share)).toEqual([null, null]);
    const [whole] = tableOf(cellsOf(STRINGS), new Map(cellsOf(STRINGS).map((c) => [c.key, 5])));
    expect(whole.rows[0].share).toBeNull();
  });
});

describe('the charts', () => {
  const HOUR = 60 * MINUTE;
  const iso = (time) => new Date(time).toISOString();
  /** W by quarters for the `hours` of a day that begins at `start`. */
  const quarters = (start, hours) => Object.fromEntries(hours.flatMap((w, h) => [0, 1, 2, 3].map((q) => [iso(start + h * HOUR + q * MINUTE * 15), w])));
  /** A day of which `hours` are read: W by hour, null for no value. */
  const dayOf = (start, hours) => ({ start, steps: hours.length * 12, series: { a: hours.flatMap((w) => Array(12).fill(w)) } });

  it('add the quarters of an ordinary day to hours', () => {
    const curve = curveOf({ ...quarters(START, [0, 1000]), [iso(START + 2 * HOUR)]: 500 });
    const day = dayOf(START, [0, 800]);
    // Half of the third hour is over.
    day.steps = 30;
    day.series.a.push(...Array(6).fill(600));
    const hours = hoursOf({ start: START, end: START + 24 * HOUR, day, ids: ['a'], curve, evening: [0, 900, 400], now: START + 2.5 * HOUR });
    expect(hours).toHaveLength(24);
    expect(hours.slice(0, 4).map((h) => h.measured)).toEqual([0, 0.8, 0.3, null]);
    // An hour without all four quarters has no value.
    expect(hours.slice(0, 4).map((h) => h.latest)).toEqual([0, 1, null, null]);
    expect(hours.slice(0, 4).map((h) => h.evening)).toEqual([0, 0.9, 0.4, null]);
    expect(hours.filter((h) => h.missing)).toEqual([]);
    expect(litHours(hours)).toEqual([1, 3]);
    expect(litHours([], [])).toEqual([0, 0]);
  });

  it.each([
    ['go forward', Date.UTC(2026, 2, 29, 12), 23],
    ['go back', Date.UTC(2026, 9, 25, 12), 25],
  ])('keep every hour of the day on which the clocks %s', (_, now, count) => {
    const start = midnight(new Date(now), 'Europe/London');
    const end = midnight(new Date(start + 36 * HOUR), 'Europe/London');
    const watts = Array.from({ length: count }, (_, i) => (i + 1) * 10);
    const hours = hoursOf({
      start, end, day: dayOf(start, watts), ids: ['a'], curve: curveOf(quarters(start, watts)), evening: watts, now: end,
    });
    expect(hours).toHaveLength(count);
    expect(hours.map((h) => h.time)).toEqual(watts.map((_, i) => start + i * HOUR));
    for (const key of ['measured', 'latest', 'evening']) {
      expect(hours.map((h) => Math.round(h[key] * 1000))).toEqual(watts);
    }
  });

  it('miss nothing at the edges of the day, where inverters sleep', () => {
    // In mid June the sun is 5 degrees high at 4:30 and at 19:35.
    const curve = curveOf(quarters(START, Array.from({ length: 24 }, (_, h) => (h < 4 || h > 20 ? 0 : 2000))));
    const day = dayOf(START, Array.from({ length: 22 }, (_, h) => (h >= 6 && h < 12 ? 900 : null)));
    const hours = (place) => hoursOf({ start: START, end: START + 24 * HOUR, day, ids: ['a'], curve, now: START + 22 * HOUR, place })
      .flatMap((h, i) => (h.missing ? [i] : []));
    expect(hours(PLACE)).toEqual([5, 12, 13, 14, 15, 16, 17, 18]);
    // Without a place only what is expected tells.
    expect(hours()).toEqual([4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  });

  it('say how the forecast leans', () => {
    const days = [{ left_out: null }, { left_out: 'curtailed' }, { left_out: 'missing' }, { left_out: null }];
    expect(hitsOf({ window: 30, days, error: 0.1, bias: 0.05 })).toMatchObject({ counted: 2, throttled: 1, incomplete: 1, leans: 'high' });
    expect(hitsOf({ window: 30, days, error: 0.1, bias: -0.05 }).leans).toBe('low');
    expect(hitsOf({ window: 30, days, error: 0.1, bias: 0.01 }).leans).toBe('even');
    expect(hitsOf({ window: 30, days: [], error: null, bias: null })).toMatchObject({ counted: 0, leans: null });
  });

  it('tell a value that is late from one that is missing', () => {
    const slot = (now, values, hasForecast = true) => slotOf({ time: START, ...values }, START + now * MINUTE, hasForecast);
    expect(slot(20, {})).toMatchObject({ measured: null, expected: null, unknown: true });
    expect(slot(20, { forecast: 90 })).toMatchObject({ expected: 90, compared: 90, unknown: false });
    expect(slot(40, { forecast: 90 })).toMatchObject({ expected: null, compared: 90, unknown: true });
    expect(slot(40, { measured: 0 })).toMatchObject({ measured: 0, unknown: false });
    // Without any forecast what lies ahead is no hole.
    expect(slot(-60, {}, false).unknown).toBe(false);
  });

  it('share one scale, and know where now is', () => {
    expect(topOf([{ measured: 3 }, { expected: 7 }], [{ compared: 5 }])).toBe(7);
    expect(topOf([])).toBe(0);
    const slots = [{ time: START }, { time: START + 15 * MINUTE }];
    expect(placeOf(START + 15 * MINUTE, slots)).toBe(1);
    expect(placeOf(START - MINUTE, slots)).toBeNull();
    expect(placeOf(START + 60 * MINUTE, slots)).toBeNull();
  });
});

describe('the source of the forecast', () => {
  const insight = { plant: { forecast: { today: 'sensor.forecast_today' } } };

  it('is not chosen once somebody chose none, though its entities stay', () => {
    expect(isChosen({ insight, info: { forecast: null } })).toBe(false);
    expect(isChosen({ insight, info: { forecast: { source: 'open_meteo' } } })).toBe(true);
  });

  it('is read from the entities until the page has its answer', () => {
    expect(isChosen({ insight })).toBe(true);
    expect(isChosen({ insight: { plant: { forecast: {} } }, info: {} })).toBe(false);
  });
});

describe('the map of the shade', () => {
  const grid = { azimuth: 10, elevation: 6 };
  const south = reachOf({ azimuth: 180, tilt: 35 }, 51.5, grid);

  it('knows where the sun can be', () => {
    expect(south.has('18/10')).toBe(true);
    expect(south.has('18/11')).toBe(false);
    expect([...south].some((k) => k.startsWith('0/'))).toBe(false);
    const wall = reachOf({ azimuth: 90, tilt: 90 }, 51.5, grid);
    expect([...wall].every((k) => Number(k.split('/')[0]) < 18)).toBe(true);
  });

  it('puts the equator in the middle on both halves of the earth', () => {
    const frame = frameOf([south], 51.5, grid);
    const column = (180 / 10 - frame.first + frame.around) % frame.around;
    expect(Math.abs(column - frame.columns / 2)).toBeLessThanOrEqual(1);
    const down = frameOf([reachOf({ azimuth: 0, tilt: 35 }, -33, grid)], -33, grid);
    const north = (0 - down.first + down.around) % down.around;
    expect(Math.abs(north - down.columns / 2)).toBeLessThanOrEqual(1);
  });

  it('tells not learned from free of shade', () => {
    const map = mapOf({ '18/5': 0, '19/5': 0.7 }, south, frameOf([south], 51.5, grid));
    expect(map).toHaveLength(south.size);
    expect(map.filter((c) => c.blocked !== null).map((c) => c.blocked).sort()).toEqual([0, 0.7]);
  });

  it('says it in words too', () => {
    expect(summaryOf({ '18/5': 0, '22/2': 0.7 }, south, grid)).toMatchObject({
      known: 2, of: south.size, shaded: 1, strongest: { blocked: 0.7, azimuth: 225, low: 12, high: 18 },
    });
    expect(summaryOf({ '18/5': 0.05 }, south, grid).strongest).toBeNull();
    expect(lettersOf(225)).toEqual(['south', 'west']);
    expect(lettersOf(359)).toEqual(['north']);
  });
});

describe('an arrangement of a plant that has lost something', () => {
  it('keeps the rest, in the same order', () => {
    const config = {
      rotate: 90,
      surfaces: { south_roof: { mirror: true, panels: { 1.1: [2, 1], 9.9: [3, 1] } }, garage: { panels: { 7: [1, 1] } }, shed: { columns: 2 } },
      obstacles: [{ type: 'chimney', surface: 'shed' }, { type: 'window', surface: 'garage' }],
      hidden_facades: ['south', 'gone'],
    };
    expect(JSON.stringify(withoutGone(config, GABLE))).toBe(JSON.stringify({
      rotate: 90, surfaces: { south_roof: { mirror: true, panels: { 1.1: [2, 1] } } }, obstacles: [{ type: 'window', surface: 'garage' }],
      hidden_facades: ['south'],
    }));
    expect(withoutGone({ surfaces: { shed: {} }, obstacles: [], hidden_facades: ['gone'] }, GABLE)).toEqual({});
  });
});

describe('whose arrangement is drawn', () => {
  const house = { rotate: 90, surfaces: { south_roof: { mirror: true } } };

  it('follows the house only without one of its own', () => {
    const card = { type: 'custom:bright-side-card', title: 'Roof' };
    expect(arrangedConfig(card, house)).toEqual({ ...card, ...house });
    const own = { ...card, obstacles: [{ type: 'chimney' }] };
    expect(arrangedConfig(own, house)).toBe(own);
    expect(arrangedConfig({ ...card, surfaces: {} }, house)).toEqual({ ...card, surfaces: {} });
    expect(arrangedConfig(card, {})).toEqual(card);
    expect(arrangedConfig(card, undefined)).toEqual(card);
  });

  it('counts a hidden facade as an arrangement', () => {
    const own = { type: 'x', hidden_facades: ['south'] };
    expect(arrangedConfig(own, house)).toBe(own);
    expect(arrangedConfig({ type: 'x' }, { hidden_facades: ['south'] })).toEqual(own);
    expect(withoutArrangement(own)).toEqual({ type: 'x' });
  });

  it('can go back to the one of the house', () => {
    const own = { type: 'x', title: 'Roof', ...house };
    expect(isArranged(own)).toBe(true);
    expect(withoutArrangement(own)).toEqual({ type: 'x', title: 'Roof' });
  });
});

describe('the page', () => {
  it('has an address for every tab', () => {
    expect(addressOf('', true)).toEqual({ tab: 'today', area: null, plantId: null });
    expect(addressOf('/solar', false)).toEqual({ tab: 'solar', area: null, plantId: null });
    expect(addressOf('/constructor', true).tab).toBe('today');
    expect(addressOf('/%', true).tab).toBe('today');
    expect(addressOf('/setup', true).tab).toBe('setup');
    expect(addressOf('/setup', false).tab).toBe('today');
    // An area of the setup is not the name of a plant.
    expect(addressOf('/setup/history', false)).toEqual({ tab: 'today', area: null, plantId: null });
    expect(addressOf('/setup/history/abc', false)).toEqual({ tab: 'today', area: null, plantId: 'abc' });
    expect(addressOf('/setup/surfaces/roof/new/abc', false)).toEqual({ tab: 'today', area: null, plantId: 'abc' });
  });

  it('has an address for every view of Solar, also of a second plant', () => {
    expect(addressOf('/solar/abc', false)).toEqual({ tab: 'solar', area: null, plantId: 'abc' });
    expect(addressOf('/solar/forecast', false)).toEqual({ tab: 'solar', area: 'forecast', plantId: null });
    expect(addressOf('/solar/shade/abc', false)).toEqual({ tab: 'solar', area: 'shade', plantId: 'abc' });
    // A part that names no view is the ID of a plant, as in the setup.
    expect(addressOf('/solar/constructor', false)).toEqual({ tab: 'solar', area: null, plantId: 'constructor' });
    expect(addressOf('/solar/yield/abc', false)).toEqual({ tab: 'solar', area: null, plantId: 'abc' });
    expect(addressOf('/solar/arrange', true).area).toBeNull();
  });

  it('opens the same view under the addresses from before', () => {
    for (const [former, area] of [['panels', null], ['forecast', 'forecast'], ['shade', 'shade']]) {
      expect(addressOf(`/${former}`, false)).toEqual({ tab: 'solar', area, plantId: null });
      expect(addressOf(`/${former}/abc`, false)).toEqual({ tab: 'solar', area, plantId: 'abc' });
    }
    // The ID of a plant stays one, whatever it says.
    expect(addressOf('/panels/shade', false)).toEqual({ tab: 'solar', area: null, plantId: 'shade' });
  });

  it('has an address for every area of the setup, also of a second plant', () => {
    expect(addressOf('/setup/arrange', true)).toEqual({ tab: 'setup', area: 'arrange', plantId: null });
    expect(addressOf('/setup/weather/abc', true)).toEqual({ tab: 'setup', area: 'weather', plantId: 'abc' });
    expect(addressOf('/setup/abc', true)).toEqual({ tab: 'setup', area: null, plantId: 'abc' });
    expect(addressOf('/setup/arrange', false).area).toBeNull();
  });

  it('speaks the languages of the card, with the same texts in each', () => {
    expect(Object.keys(PAGE_LANGUAGES)).toEqual(Object.keys(LANGUAGES));
    const holes = (text) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();
    for (const words of Object.values(PAGE_LANGUAGES)) {
      expect(Object.keys(words)).toEqual(Object.keys(PAGE_LANGUAGES.en));
      for (const [name, text] of Object.entries(words)) {
        expect(text.trim(), name).not.toBe('');
        expect(holes(text), name).toEqual(holes(PAGE_LANGUAGES.en[name]));
      }
    }
    expect(pageTextFor('de-CH')('tabToday')).toBe('Heute');
    expect(pageTextFor('de')('accept')).toBe(LANGUAGES.de.accept);
  });

  it('keeps to the steps of text and corners of its family', () => {
    const sizes = [...PAGE_STYLE.replace(/\.sky text \{[^}]*\}/, '').matchAll(/font-size: ([\d.]+px)/g)].map(([, size]) => size);
    expect([...new Set(sizes)].sort()).toEqual(['12px', '13px', '15px', '18px', '32px']);
    const weights = [...PAGE_STYLE.matchAll(/font-weight: (\w+)/g)].map(([, weight]) => weight);
    expect([...new Set(weights)].sort()).toEqual(['400', '600']);
    expect(PAGE_STYLE).toContain('--primary-color: var(--ha-family-accent, #44739e)');
    expect(PAGE_STYLE).toContain('prefers-reduced-motion');
  });

  it('counts the edges of a phone once', () => {
    // Home Assistant pads the element around a page; only an older one does not.
    expect(isPadded({ style: { paddingTop: 'var(--safe-area-inset-top)' } })).toBe(true);
    expect(isPadded({ style: { paddingTop: '' } })).toBe(false);
    expect(isPadded(null)).toBe(false);

    const rules = [...PAGE_STYLE.matchAll(/([^{};]+)\{((?:[^{}]|\$\{[^}]*\})*)\}/g)].map(([, name, body]) => [name.trim(), body]);
    const rule = (name) => rules.filter(([found]) => found.endsWith(name)).map(([, body]) => body).join(' ');
    // Only a bare page keeps them free itself.
    expect(rule(':host')).toContain('--bs-own-top: 0px; --bs-own-bottom: 0px; --bs-own-left: 0px; --bs-own-right: 0px;');
    expect(rule(':host')).toContain('min-height: calc(var(--bs-screen) - var(--bs-edge-top) - var(--bs-edge-bottom))');
    expect(rule(':host(.bare)')).toContain('--bs-edge-top: 0px; --bs-edge-bottom: 0px;');
    // Head, sides and tabs never ask the phone directly, which would count an edge twice.
    for (const name of ['header', '.update:not(:empty)', 'main', ':host(.below) .tabs']) {
      expect(rule(name), name).not.toContain('safe-area');
    }
    // What sticks stays clear of the edges while the document scrolls.
    expect(rule('header')).toContain('top: var(--bs-edge-top)');
    expect(rule(':host(.below) .tabs')).toContain('bottom: var(--bs-edge-bottom)');
    expect(PAGE_STYLE).toContain(':host(.below) { --bs-below: calc(65px + var(--safe-area-inset-bottom');
  });

  it('is not loaded by a dashboard', () => {
    const folder = new URL('../custom_components/bright_side/frontend/', import.meta.url);
    const loaded = new Set();
    const follow = (name) => {
      if (loaded.has(name)) return;
      loaded.add(name);
      for (const [, next] of readFileSync(new URL(name, folder), 'utf8').matchAll(/from '\.\/([\w-]+\.js)'/g)) follow(next);
    };
    follow('bright-side-card.js');
    expect([...loaded].filter((name) => name.includes('page'))).toEqual([]);
  });
});

describe('the seams between the views', () => {
  beforeEach(() => fakeDom(vi));
  afterEach(() => vi.unstubAllGlobals());

  it('leaves the switch of the views in place, so that it keeps the focus', () => {
    const before = { ...VIEWS };
    const view = (bar) => ({ ...before.yield, Tab: class {
      root = new FakeElement('div');
      bar = bar ? new FakeElement('div') : undefined;
      update() {}
    } });
    Object.assign(VIEWS, { yield: view(true), shade: view(false), forecast: view(true) });
    try {
      const page = { words: pageTextFor('en'), area: null };
      const tab = new SolarTab(page);
      tab.update();
      const chosen = tab.choice.root.children[0];
      chosen.focus();
      for (const area of ['shade', 'forecast', null]) {
        page.area = area;
        tab.update();
        expect(FakeElement.focused).toBe(chosen);
        expect(tab.bar.children).toEqual([tab.choice.root, tab.open.bar].filter(Boolean));
      }
    } finally {
      Object.assign(VIEWS, before);
    }
  });

  it('draws nothing while the page was left, so that nothing asks again', () => {
    const tab = { root: new FakeElement('div'), update: vi.fn() };
    const page = Object.assign(new BrightSidePage(), {
      card: { insight: { settled: false, values: { up: true }, plant: {} } }, tab: 'setup', words: pageTextFor('en'),
      notice: new FakeElement('div'), main: new FakeElement('main'), place: new FakeElement('div'), content: new FakeElement('div'),
      before: new FakeElement('div'), classList: { toggle: vi.fn() }, _hass: { themes: {}, config: {} },
      judge: () => ({ looks: [] }), showTabs: vi.fn(), isConnected: false,
    });
    page.tabs.set('setup', tab);
    page.update();
    expect(tab.update).not.toHaveBeenCalled();
    page.isConnected = true;
    page.update();
    expect(tab.update).toHaveBeenCalledTimes(1);
  });

  it('forgets the hit rate of one plant when another is opened', () => {
    const page = Object.assign(new BrightSidePage(), {
      _hass: {}, _route: { path: '/solar/forecast/second' }, card: {}, plantId: 'first', tab: 'solar', area: 'forecast',
      info: { plants: [] }, score: { error: 0.1 }, failed: 'no answer', tabs: new Map(),
      build: vi.fn(), refresh: vi.fn(), update: vi.fn(),
    });
    page.start();
    expect(page.plantId).toBe('second');
    expect([page.info, page.score, page.failed]).toEqual([undefined, undefined, null]);
  });
});

describe('the chart of a day', () => {
  const HOUR = 60 * MINUTE;
  const NOW = START + 12.5 * HOUR;
  beforeEach(() => fakeDom(vi));
  afterEach(() => vi.unstubAllGlobals());

  const watts = (start, value) => Object.fromEntries(Array.from({ length: 96 }, (_, i) =>
    [new Date(start + i * 15 * MINUTE).toISOString(), i >= 24 && i < 72 ? value : 0]));
  const words = pageTextFor('en');
  /** The page at half past twelve; what it has is chosen per test. */
  function page({ evening = true, source = true, measured = true, settled = true, read = true } = {}) {
    const series = { a: Array.from({ length: 150 }, (_, i) => (measured && i >= 72 ? 600 : 0)) };
    const states = source ? {
      'sensor.today': { state: '24.2', attributes: { unit_of_measurement: 'kWh', watts: watts(START, 1000) } },
      'sensor.tomorrow': { state: '29', attributes: { unit_of_measurement: 'kWh', watts: watts(START + 24 * HOUR, 3000) } },
    } : {};
    return {
      words, number: (v, digits = 0) => v.toFixed(digits), clock: (t) => `${new Date(t).getUTCHours()}:00`,
      hass: { states, config: { time_zone: 'UTC' } },
      info: { forecast: source ? { source: 'open_meteo' } : null },
      evening: evening ? { day: '2026-06-12', hours: Array.from({ length: 24 }, (_, h) => (h >= 6 && h < 18 ? 2000 : 0)) } : undefined,
      insight: {
        settled, cells: [{ power: 'a' }], day: read ? { start: START, steps: measured ? 150 : 0, series } : null,
        values: { delivered: measured ? 3.9 : null, over: false },
        plant: { forecast: source ? { today: 'sensor.today', tomorrow: 'sensor.tomorrow' } : {} },
      },
    };
  }
  const model = (name, options) => dayModel(page(options), name, NOW);
  const values = (m, key) => m.entries.map((e) => e[key]);

  it('has the same hours, scale and legend for both days', () => {
    const today = model('today');
    const tomorrow = model('tomorrow');
    expect(today.entries).toHaveLength(12);
    expect(tomorrow.entries).toHaveLength(12);
    expect(tomorrow.top).toBe(today.top);
    expect(today.top).toBe(3);
    expect(today.beside && tomorrow.beside).toBe(true);
    // The evening before of tomorrow is not over: no pale bars and no legend for them.
    expect(values(tomorrow, 'pale')).toEqual(Array(12).fill(null));
    expect(tomorrow.series).toEqual(today.series);
    expect(values(tomorrow, 'full')).toEqual(Array(12).fill(null));
    // The evening before beside what was measured, the latest forecast as the line.
    expect(today.entries[6]).toMatchObject({ full: 0.3, pale: 2 });
    // A whole hour beside the one that is not over yet.
    expect(today.entries[5].full).toBe(0.6);
    expect(today.line.values[6]).toBe(1);
    expect(tomorrow.line.values[6]).toBe(3);
    expect(today.now).toBe(6.5);
    expect(tomorrow.now).toBeNull();
  });

  it('is without the evening before where there is no curve, also for another day', () => {
    for (const options of [{ evening: false }, {}]) {
      const p = page(options);
      if (p.evening) p.evening.day = '2026-06-11';
      const today = dayModel(p, 'today', NOW);
      expect(values(today, 'pale')).toEqual(Array(12).fill(null));
      expect(today.line.values[6]).toBe(1);
      expect(today.beside).toBe(true);
    }
  });

  it('has only what was measured without a source', () => {
    const today = model('today', { source: false });
    expect(today.line).toBeNull();
    expect(today.beside).toBe(false);
    expect(values(today, 'pale').filter((v) => v !== null)).toEqual([]);
    expect(today.entries.map((e) => e.full)).toContain(0.6);
    expect(model('today', { source: false, measured: false }).entries).toEqual([]);
  });

  it('keeps the forecasts without a measured value, and judges only a day that was read', () => {
    const unread = model('today', { read: false });
    expect(values(unread, 'full').filter((v) => v !== null)).toEqual([]);
    expect(values(unread, 'missing')).not.toContain(true);
    expect(values(unread, 'pale')).toContain(2);
    const silent = page();
    silent.insight.day.series.a = Array(150).fill(null);
    expect(dayModel(silent, 'today', NOW).entries.filter((e) => e.missing).length).toBeGreaterThan(0);
    silent.insight.settled = false;
    expect(values(dayModel(silent, 'today', NOW), 'missing')).not.toContain(true);
  });

  it('says the values of an hour to the arrow keys and a screen reader', () => {
    vi.useFakeTimers({ now: NOW });
    const chart = new DayChart('today');
    const p = page();
    chart.update(p);
    expect([chart.value.textContent, chart.text.textContent]).toEqual(['about 24.2\u00a0kWh', '3.9\u00a0kWh of it so far']);
    const bars = chart.host.children[0];
    const area = bars.children[0];
    const press = (key) => area.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key }));
    for (let i = 0; i < 7; i++) press('ArrowRight');
    expect(chart.value.textContent).toBe('0.3\u00a0kWh');
    expect(chart.text.textContent).toBe('12:00 · measured so far · Forecast the evening before 2.0\u00a0kWh · Latest forecast 1.0\u00a0kWh');
    expect(area.attributes['aria-valuetext']).toBe('12:00: Measured 0.3\u00a0kWh, Forecast the evening before 2.0\u00a0kWh, Latest forecast 1.0\u00a0kWh');
    expect(area.dataset.focus).toBe('hours-today');
    // Drawn anew, the hour stays picked.
    p.insight.day.series.a = Array(150).fill(1000);
    chart.update(p);
    expect(chart.host.children[0]).not.toBe(bars);
    // The hours before are lit now; the picked one is still that of noon.
    expect(chart.value.textContent).toBe('0.5\u00a0kWh');
    const now = chart.host.children[0].children[0];
    now.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' }));
    expect(chart.value.textContent).toBe('about 24.2\u00a0kWh');
    vi.useRealTimers();
  });

  it('explains only what is drawn', () => {
    const legend = (name, options) => {
      vi.useFakeTimers({ now: NOW });
      const chart = new DayChart(name);
      chart.update(page(options));
      vi.useRealTimers();
      return chart.host.children[0].children.find((c) => c.className === 'bar-legend').said;
    };
    expect(legend('today')).toBe('Measured Forecast the evening before Latest forecast');
    expect(legend('tomorrow')).toBe('Measured Latest forecast');
    expect(legend('today', { evening: false })).toBe('Measured Latest forecast');
    expect(legend('today', { source: false })).toBe('Measured');
  });

  it('asks for the curve of today, and is without one when that fails', async () => {
    vi.useFakeTimers({ now: NOW });
    const shown = async (history) => {
      const sent = [];
      const el = Object.assign(new BrightSidePage(), {
        words, _hass: {
          config: { time_zone: 'UTC' },
          callWS: async (message) => {
            sent.push(message);
            return message.type === 'bright_side/history' ? history() : { plants: [] };
          },
        },
        update() {},
      });
      el.picker = {};
      await el.refresh();
      clearTimeout(el.soon);
      return { el, sent };
    };
    const { el, sent } = await shown(() => ({ hours: { forecast: [1, 2] } }));
    expect(sent[0]).toEqual({ type: 'bright_side/history', start: dateIn(NOW, 'UTC'), end: '2026-06-12' });
    expect(el.evening).toEqual({ day: '2026-06-12', hours: [1, 2] });
    const old = await shown(() => Promise.reject(Object.assign(new Error('Unknown command.'), { code: 'unknown_command' })));
    expect(old.el.evening).toEqual({ day: '2026-06-12', hours: null });
    expect(old.el.failed).toBeNull();
    vi.useRealTimers();
  });
});

describe('while the values of today are being read', () => {
  const page = (settled) => ({
    words: (name) => name, number: String, clock: String, hass: { config: { time_zone: 'UTC' }, callWS: () => new Promise(() => {}) },
    insight: { settled, day: null, cells: [], values: { kwh: new Map() } }, card: {},
  });

  it('says so, and does not judge', () => {
    expect(verdictOf({ looks: [] }, {}, { settled: false }).title).toEqual(['checking']);
    expect(verdictOf({ looks: [] }, {}, { info: {}, missing: true }).title).toEqual(['noAnswer']);
    for (const words of Object.values(PAGE_LANGUAGES)) expect(words.noAnswerText).toBeTruthy();
  });

  it('shows shapes where there is nothing to draw yet', () => {
    fakeDom(vi);
    const chart = { root: new FakeElement('div'), model: { entries: [] } };
    const [, , waiting, none] = courseIn(page(false), 'today', chart);
    expect([waiting.attributes['aria-label'], none]).toEqual(['loading', null]);
    expect(courseIn(page(false), 'tomorrow', chart)[2]).toBeNull();
    const tab = new PanelsTab(page(false));
    tab.update();
    expect(tab.table.hidden).toBe(true);
    expect(tab.instead.children[0].attributes['aria-label']).toBe('loading');
    vi.unstubAllGlobals();
  });
});

const widthOf = (text) => [...text].reduce((sum, c) => sum + (/[.,: ]/.test(c) ? 0.3 : 0.6), 0);

describe('the house of Yield', () => {
  afterEach(() => vi.unstubAllGlobals());

  const page = (plant, energy = () => 1.234) => {
    const of = cellsOf(plant);
    return {
      words: pageTextFor('en'), number: (v, digits) => (v === null ? '–' : v.toFixed(digits)), hass: { config: { latitude: 51.5 } },
      insight: { plant, cells: of, settled: true, day: { start: START, steps: 0, series: {} }, values: { kwh: new Map(of.map((c) => [c.key, energy(c)])) } },
      review: { looks: [] }, card: { openCell: vi.fn() },
    };
  };
  const shown = (at) => {
    fakeDom(vi);
    const tab = new PanelsTab(at);
    tab.update();
    return tab;
  };
  const cellOf = (tab, surface, label) => tab.house.picture.cells.get(key(surface, label));

  it('has every panel in one unit, also in the list', () => {
    const tab = shown(page(GABLE, (c) => (c.label === '1.2' ? 0.94 : 1.234)));
    expect(tab.title.textContent).toBe('Every panel, in\u00a0kWh · Today');
    expect(cellOf(tab, 'south_roof', '1.1').value.textContent).toBe('1.23');
    expect(cellOf(tab, 'south_roof', '1.2').value.textContent).toBe('0.94');
    expect(cellOf(tab, 'south_roof', '1.2').element.attributes['aria-label']).toBe('South roof 1.2: 0.94\u00a0kWh, 76\u00a0% of the best panel of its surface');
    // One on each roof that has a panel 1.2.
    expect(tab.table.find('0.94\u00a0kWh')).toHaveLength(2);
  });

  it('is in Wh in the morning', () => {
    const tab = shown(page(GABLE, () => 0.412));
    expect(tab.title.textContent).toBe('Every panel, in\u00a0Wh · Today');
    expect(cellOf(tab, 'garage', '1').value.textContent).toBe('412');
  });

  it('shows a panel without a value as unknown, not as 0', () => {
    const { element, value } = cellOf(shown(page(GABLE, (c) => (c.label === '1.2' ? null : 2))), 'south_roof', '1.2');
    expect(value.textContent).toBe('–');
    expect(element.classList.contains('unknown')).toBe(true);
    expect(element.classList.contains('lone')).toBe(true);
    expect(element.attributes['aria-label']).toBe('South roof 1.2: No data');
  });

  it('chooses the panel that was asked for, in the numbers of today, and shows its box', () => {
    fakeDom(vi);
    vi.stubGlobal('CSS', { escape: String });
    const at = { ...page(GABLE), wanted: key('south_roof', '1.1'), clock: String, info: null };
    at.card.mayAccept = () => false;
    const tab = new PanelsTab(at);
    tab.load = vi.fn();
    Object.assign(tab, { kind: 'week', offset: -1 });
    tab.update();
    expect([tab.kind, tab.offset, at.wanted]).toEqual(['day', 0, null]);
    expect(at.card.openCell).not.toHaveBeenCalled();
    expect(tab.box.root.hidden).toBe(false);
    expect(tab.box.title.textContent).toBe('South roof 1.1');
    expect(FakeElement.focused).toBe(tab.box.title);
    // Of other days the box says nothing.
    tab.go('week', 0);
    expect([tab.opened, tab.box.root.hidden]).toEqual([null, true]);
  });

  it('opens the pop-up of a panel by a tap and by Enter', () => {
    const at = page(GABLE);
    const tab = shown(at);
    const { element } = cellOf(tab, 'south_roof', '1.1');
    const { root } = tab.house.picture;
    root.closest = () => element;
    root.click();
    root.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' }));
    root.dispatchEvent(Object.assign(new Event('keydown'), { key: 'a' }));
    expect(at.card.openCell.mock.calls).toEqual([[key('south_roof', '1.1'), element], [key('south_roof', '1.1'), element]]);
  });

  it('follows the arrangement, also one changed in another window', () => {
    const at = page(GABLE);
    const tab = shown(at);
    const first = tab.house.picture;
    tab.update();
    expect(tab.house.picture).toBe(first);
    at.insight = { ...at.insight, plant: { ...GABLE, arrangement: { surfaces: { south_roof: { columns: 2 } } } } };
    tab.update();
    expect(tab.house.picture).not.toBe(first);
    expect(tab.house.picture.layout.blocks[0].count.columns).toBe(2);
    expect(cellOf(tab, 'south_roof', '1.1').value.textContent).toBe('1.23');
    // The facades have no energy, so they are not on this house.
    expect(tab.house.picture.bars.size).toBe(0);
  });

  it('keeps the values of 60 panels readable on a phone', () => {
    const plant = { ...EAST_WEST, surfaces: EAST_WEST.surfaces.map((s) => ({ ...s, panels: count(30).map((label) => ({ label, power: `sensor.${s.id}_${label}` })) })) };
    const tab = shown(page(plant));
    const { house } = tab;
    for (const width of [326, 180]) {
      house.place.clientWidth = width;
      house.fit();
      const drawn = Math.max(width, parseFloat(house.picture.root.style.minWidth) || 0);
      const size = parseFloat(house.picture.root.style.values['--value-size']);
      expect(size * Math.min(1.8, drawn / house.picture.width)).toBeGreaterThanOrEqual(8.95);
      // It fits into its panel.
      expect(size * house.longest).toBeLessThanOrEqual(39.1);
    }
  });

  const sixty = (arrangement) => ({
    ...EAST_WEST,
    arrangement,
    surfaces: EAST_WEST.surfaces.map((s) => ({ ...s, panels: count(30).map((label) => ({ label, power: `sensor.${s.id}_${label}` })) })),
  });
  const plants = { small: GABLE, automatic: sixty(), saved: sixty({ surfaces: { east_roof: { columns: 4 }, west_roof: { columns: 4 } } }) };
  // Unknown, three figures of Wh, and the widest of kWh.
  const energies = { unknown: null, short: 0.165, long: 12.34 };

  for (const [plant, of] of Object.entries(plants)) {
    for (const width of [300, 1100]) {
      for (const [length, energy] of Object.entries(energies)) {
        it(`never lays a number over a value: ${plant} plant, ${width} px, ${length} values`, () => {
          const at = page(of, () => energy);
          // A marked panel, whose corner the number has to keep clear of too.
          at.review.looks = [{ cell: at.insight.cells[0] }];
          const tab = shown(at);
          const { house } = tab;
          house.place.clientWidth = width;
          house.fit();
          const { root, cells: drawn } = house.picture;
          const scale = Math.min(1.8, Math.max(width, parseFloat(root.style.minWidth) || 0) / house.picture.width);
          const value = parseFloat(root.style.values['--value-size']);
          const size = parseFloat(root.style.values['--id-size']);
          expect(value * scale).toBeGreaterThanOrEqual(8.9);
          if (root.classList.contains('unnumbered')) return;
          expect(size * scale).toBeGreaterThanOrEqual(6);
          for (const cell of drawn.values()) {
            const number = cell.element.children.find((c) => c.attributes.class === 'id');
            if (number.attributes.display === 'none') continue;
            const own = parseFloat(number.style.values['--id-size']);
            expect(own * scale).toBeGreaterThanOrEqual(6);
            const line = Number(number.attributes.y);
            const below = Number(cell.value.attributes.y);
            expect(below - 0.8 * value - (line + 0.2 * size)).toBeGreaterThanOrEqual(1.4);
            // The panel is 44 high and its value stands 11 above its lower edge.
            expect(line - 0.8 * size).toBeGreaterThanOrEqual(below - 33 + 1.9);
            // The corner begins 9.5 right of the middle, the panel ends 21 to either side.
            const middle = Number(cell.value.attributes.x);
            const half = (own * widthOf(number.textContent)) / 2;
            const at = Number(number.attributes.x);
            expect(at - half).toBeGreaterThanOrEqual(middle - 19.2);
            expect(at + half).toBeLessThanOrEqual(middle + (cell.element.classList.contains('weak') ? 9.1 : 21));
          }
        });
      }
    }
  }

  it('drops the numbers before a value gets small, and keeps the names', () => {
    const tab = shown(page(plants.saved, () => 0.165));
    tab.house.place.clientWidth = 150;
    tab.house.fit();
    expect(tab.house.picture.root.classList.contains('unnumbered')).toBe(true);
    expect(cellOf(tab, 'east_roof', '7').element.attributes['aria-label']).toMatch(/^East roof 7: /);
  });
});

describe('fetching older days', () => {
  const DAY = 24 * 60 * MINUTE;
  const NOW = Date.UTC(2026, 5, 15, 12);
  const IDLE = { running: false, month: null, done: 0, of: 0, error: null, finished: false };
  const words = (key, values) => [key, ...Object.values(values ?? {})].join(' ');

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    fakeDom(vi);
    vi.stubGlobal('CSS', { escape: String });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** A Home Assistant with a history; `house.state` is how far the fetch is. */
  function house({ state = IDLE, source = true, recorder = true, first = '2026-06-01', holes = 2, missing = [], refuse = null, toFetch = false } = {}) {
    const house = { state: { ...state }, sent: [] };
    const callWS = async (message) => {
      house.sent.push(message);
      if (message.type === 'recorder/list_statistic_ids') return [];
      if (message.type === 'bright_side/history/fetch') {
        if (refuse) throw Object.assign(new Error('refused'), { code: refuse });
        if (!message.stop) house.state = { ...IDLE, running: true };
        return { ...house.state };
      }
      const days = [];
      for (let time = Date.parse(message.start ?? '2026-06-15'); time <= Date.parse(message.end ?? '2026-06-15'); time += DAY) {
        const day = new Date(time).toISOString().slice(0, 10);
        days.push({ day, measured: day >= '2026-06-01' && Number(day.slice(8)) > holes ? 1000 : null });
      }
      return { first, days, fetch: { ...house.state }, statistics: { available: recorder, missing }, energy_to_fetch: toFetch };
    };
    const page = house.page = {
      words, round: 1, plantId: null, info: { forecast: source ? { source: 'open_meteo' } : null },
      hass: { callWS, config: { time_zone: 'UTC' }, locale: { language: 'en' } },
      insight: { plant: { entry_id: 'plant' }, cells: [{ power: 'sensor.a', label: '1', surface: { name: 'Roof' } }] },
      plant: { entry_id: 'plant' },
      update: () => {},
      refresh: vi.fn(() => {
        page.round++;
        house.area.update();
      }),
    };
    house.area = new HistoryArea(page);
    house.open = async () => {
      house.area.update();
      await vi.advanceTimersByTimeAsync(0);
    };
    house.orders = () => house.sent.filter((m) => m.type === 'bright_side/history/fetch');
    house.buttons = () => house.area.actions.children.map((b) => b.said);
    house.said = () => house.area.root.said;
    return house;
  }
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const answer = async (said) => {
    FakeElement.asked.press(said);
    FakeElement.asked.close();
    await settle();
  };

  it('says what is there, and reads all days that can be stored', async () => {
    const h = house();
    await h.open();
    expect(h.sent[0]).toEqual({ type: 'bright_side/history', start: '2024-01-01', end: '2026-06-14' });
    expect(h.area.there.textContent).toBe('historyFrom June 1, 2026 2');
    expect(h.buttons()).toEqual(['historyFetchAll', 'historyFetchOwn']);
    expect(h.said()).toContain('historyLearns');
    const empty = house({ first: null });
    await empty.open();
    expect(empty.area.there.textContent).toBe('historyNothing');
    const whole = house({ holes: 0 });
    await whole.open();
    expect(whole.area.there.textContent).toBe('historyFromNone June 1, 2026 0');
  });

  it('says when house, grid or battery are left to fetch, also after a run', async () => {
    const h = house({ toFetch: true, state: { ...IDLE, done: 6, of: 6, finished: true } });
    await h.open();
    expect(h.area.left.hidden).toBe(false);
    expect(h.area.left.textContent).toBe('historyEnergyLeft');
    expect(h.buttons()).toEqual(['historyFetchAll', 'historyFetchOwn']);
    h.area.leave();
    const none = house();
    await none.open();
    expect(none.area.left.hidden).toBe(true);
    none.area.leave();
  });

  it('asks for nothing outside before the question is answered with yes', async () => {
    const h = house();
    await h.open();
    FakeElement.asked = null;
    h.area.actions.press('historyFetchAll');
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(FakeElement.asked.said).toContain('historyAskText');
    expect(h.orders()).toEqual([]);
    // Escape closes the dialog without an answer, and so does Cancel.
    FakeElement.asked.close();
    await settle();
    h.area.actions.press('historyFetchAll');
    await settle();
    await answer('historyNo');
    expect(h.orders()).toEqual([]);
    // The answer is not kept: the next run asks again, and only yes sends.
    FakeElement.asked = null;
    h.area.actions.press('historyFetchAll');
    await settle();
    expect(FakeElement.asked).not.toBeNull();
    await answer('historyYes');
    expect(h.orders()).toEqual([{ type: 'bright_side/history/fetch', entry_id: 'plant', forecasts: true }]);
    h.area.leave();
  });

  it('names the host and the rounding in the question, in every language', () => {
    for (const texts of Object.values(PAGE_LANGUAGES)) {
      expect(texts.historyAskText).toContain('previous-runs-api.open-meteo.com');
      expect(texts.historyAskText).toMatch(/kilomet/i);
      expect(texts.historyAskText).toContain('36');
    }
  });

  it('starts without a question from Home Assistant alone', async () => {
    const h = house();
    await h.open();
    FakeElement.asked = null;
    h.area.actions.press('historyFetchOwn');
    await settle();
    expect(FakeElement.asked).toBeNull();
    expect(h.orders()).toEqual([{ type: 'bright_side/history/fetch', entry_id: 'plant', forecasts: false }]);
    h.area.leave();
  });

  it('offers no old forecasts without a weather source, and says why', async () => {
    const h = house({ source: false });
    await h.open();
    expect(h.buttons()).toEqual(['historyFetchOwn']);
    expect(h.area.hint.textContent).toBe('historyNoSource');
  });

  it('offers nothing without the recorder', async () => {
    const h = house({ recorder: false });
    await h.open();
    expect(h.buttons()).toEqual([]);
    expect(h.area.actions.hidden).toBe(true);
    expect(h.said()).toContain('noStatistics');
  });

  it.each(['no_source', 'no_recorder', 'other'])('says when the command refuses: %s', async (code) => {
    const h = house({ refuse: code });
    await h.open();
    h.area.actions.press('historyFetchOwn');
    await settle();
    expect(h.area.hint.textContent).toBe({ no_source: 'historyNoSource', no_recorder: 'noStatistics', other: 'historyRefused refused' }[code]);
    h.area.leave();
  });

  it('asks every few seconds while it is open, and not otherwise', async () => {
    const h = house();
    await h.open();
    const asked = h.sent.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.sent.length - asked).toBe(5);
    // Only how it stands, not all the days again.
    expect(h.sent.at(-1)).toEqual({ type: 'bright_side/history' });
    h.area.leave();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(h.sent.length - asked).toBe(5);
    await h.open();
    expect(h.sent.at(-1).start).toBe('2024-01-01');
    h.area.leave();
  });

  it('tells the month and how far it is, never a percentage, and stops', async () => {
    const h = house({ state: { ...IDLE, running: true, month: '2026-05', done: 1, of: 6 } });
    await h.open();
    expect(h.said()).toContain('historyAt May 2026');
    expect(h.said()).toContain('historyCount 1 6');
    expect(h.said()).not.toContain('%');
    expect(h.buttons()).toEqual(['historyStop']);
    h.area.actions.press('historyStop');
    await settle();
    expect(h.orders()).toEqual([{ type: 'bright_side/history/fetch', entry_id: 'plant', stop: true }]);
    expect(h.said()).toContain('historyStopping');
    h.state = { ...IDLE, done: 2, of: 6 };
    await vi.advanceTimersByTimeAsync(4_000);
    expect(h.said()).toContain('historyStopped historyKept');
    expect(h.buttons()).toEqual(['historyFetchAll', 'historyFetchOwn']);
    h.area.leave();
  });

  it('has the other tabs read anew when it is finished', async () => {
    const h = house({ state: { ...IDLE, running: true, month: '2026-05', done: 1, of: 6 } });
    await h.open();
    expect(h.page.refresh).not.toHaveBeenCalled();
    h.state = { ...IDLE, done: 6, of: 6, finished: true };
    await vi.advanceTimersByTimeAsync(4_000);
    expect(h.page.refresh).toHaveBeenCalledOnce();
    expect(h.said()).toContain('historyDone historyDoneText');
    h.area.leave();
  });

  it('has them read anew also when somebody leaves while it runs', async () => {
    const h = house({ state: { ...IDLE, running: true, of: 6 } });
    await h.open();
    const { round } = h.page;
    h.area.leave();
    expect(h.page.round).toBe(round + 1);
  });

  it.each([
    ['offline', 'historyOffline'], ['limit', 'historyLimit'], ['not_covered', 'historyNotCovered'], ['unknown', 'historyUnknown'],
  ])('says after the error %s what happened and what is kept, and goes on', async (error, said) => {
    const h = house({ state: { ...IDLE, done: 2, of: 6, error } });
    await h.open();
    expect(h.said()).toContain(`${said} ${said}Why historyKept`);
    expect(h.buttons()).toEqual(['historyGoOn', 'historyFetchOwn']);
    // Going on with old forecasts asks like every run.
    FakeElement.asked = null;
    h.area.actions.press('historyGoOn');
    await settle();
    expect(FakeElement.asked).not.toBeNull();
    expect(h.orders()).toEqual([]);
    await answer('historyNo');
    h.area.leave();
  });

  it('goes on without a question after a run from Home Assistant alone', async () => {
    const h = house();
    await h.open();
    h.area.actions.press('historyFetchOwn');
    await settle();
    h.state = { ...IDLE, error: 'unknown' };
    await vi.advanceTimersByTimeAsync(4_000);
    expect(h.buttons()).toEqual(['historyGoOn']);
    FakeElement.asked = null;
    h.area.actions.press('historyGoOn');
    await settle();
    expect(FakeElement.asked).toBeNull();
    expect(h.orders().at(-1).forecasts).toBe(false);
    h.area.leave();
  });

  it('names the panels without statistics with the reason', async () => {
    const h = house({ missing: ['x'] });
    await h.open();
    expect(h.area.without.textContent).toBe('noStatisticsOf Roof 1');
    h.area.leave();
  });

  it('says when the history cannot be read, and asks again', async () => {
    const h = house();
    h.page.hass.callWS = async () => Promise.reject(new Error('gone'));
    await h.open();
    expect(h.said()).toContain('historyUnread gone');
    h.area.leave();
  });

  it('is an area of the setup, which is for administrators only', () => {
    expect(addressOf('/setup/history', true)).toEqual({ tab: 'setup', area: 'history', plantId: null });
    expect(addressOf('/setup/history', false)).toMatchObject({ tab: 'today', area: null });
  });
});

describe('the view Forecast', () => {
  const DAY = 24 * 60 * MINUTE;
  // A Wednesday, so that the week holds days that are over and days to come.
  const NOW = Date.UTC(2026, 5, 17, 12, 30);
  const TODAY = '2026-06-17';
  const words = pageTextFor('en');
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    fakeDom(vi);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const SCORE = {
    window: 30, error: 0.137, bias: 0.06,
    days: [{ day: '2026-06-15', left_out: null, forecast: 14, measured: 10 }, { day: '2026-06-16', left_out: 'missing', forecast: null, measured: null }],
  };
  /** Every day stored with a forecast, also tomorrow; those before `again` recalculated. */
  const history = (again) => ({ start = TODAY, end = TODAY }) => {
    const days = [];
    for (let t = Date.parse(start); t <= Date.parse(end); t += DAY) {
      const day = new Date(t).toISOString().slice(0, 10);
      days.push({ day, measured: day < TODAY ? 10_000 : null, forecast: 11_000, recalculated: day < again });
    }
    return { first: '2026-01-01', days, panels: [], statistics: { available: true, missing: [] }, hours: { forecast: Array(24).fill(500) } };
  };
  function shown({ source = true, again = '2000-01-01', quips = true } = {}) {
    const watts = (start) => Object.fromEntries(Array.from({ length: 96 }, (_, i) =>
      [new Date(start + i * 15 * MINUTE).toISOString(), i >= 24 && i < 72 ? 1000 : 0]));
    const midnightToday = Date.parse(TODAY);
    const states = source ? {
      'sensor.today': { state: '24', attributes: { watts: watts(midnightToday) } },
      'sensor.tomorrow': { state: '29', attributes: { watts: watts(midnightToday + DAY) } },
    } : {};
    const answer = history(again);
    const page = {
      words, number: (v, digits = 0) => v.toFixed(digits), clock: (t) => `${new Date(t).getUTCHours()}:00`, quips, round: 1, admin: true,
      go: () => new FakeElement('a'), address: () => '/bright-side/setup/history', score: source ? SCORE : { window: 30, days: [], error: null, bias: null },
      info: { forecast: source ? { source: 'open_meteo' } : null }, evening: { day: TODAY, hours: Array(24).fill(500) },
      hass: { states, config: { time_zone: 'UTC' }, locale: { language: 'en' }, callWS: async (m) => (m.type === 'bright_side/history' ? answer(m)
        : { 'sensor.a': [{ start: Date.parse(m.start_time) + 12 * 60 * MINUTE, mean: 1000 }] }) },
      insight: {
        settled: true, cells: [{ key: 'a', power: 'sensor.a' }], day: { start: midnightToday, steps: 0, series: {} },
        values: { kwh: new Map([['a', 3]]), delivered: 3, over: false },
        plant: { forecast: source ? { today: 'sensor.today', tomorrow: 'sensor.tomorrow' } : {} },
      },
    };
    const tab = new ForecastTab(page);
    const go = async (kind, offset) => {
      tab.go(kind, offset);
      await vi.advanceTimersByTimeAsync(0);
    };
    return { tab, page, go };
  }
  const legendOf = (element) => {
    const all = (e) => [e, ...e.children.flatMap((c) => (c instanceof FakeElement ? all(c) : []))];
    return all(element).find((e) => e.className === 'bar-legend')?.said;
  };
  const marked = (element) => element.children.flatMap((c) => (c instanceof FakeElement ? marked(c) : []))
    .concat(element.className?.split(' ').includes('again') && element.className.startsWith('column') ? [element] : []);

  it('goes one day ahead and no further', async () => {
    const { tab, go } = shown();
    await go('day', 2);
    expect(tab.offset).toBe(1);
    expect(tab.boxes.tomorrow.hidden).toBe(false);
    expect(tab.boxes.today.hidden).toBe(true);
    expect(tab.lines.said).toContain(words('noBeyond'));
  });

  it('says nothing of an evening before for tomorrow, although a forecast is stored already', async () => {
    const { tab, go } = shown();
    await go('day', 1);
    expect(legendOf(tab.boxes.tomorrow)).toBe('Latest forecast');
    expect(tab.charts.tomorrow.model.entries.map((e) => e.pale).filter((v) => v !== null)).toEqual([]);
    expect(tab.charts.tomorrow.model.says.map((s) => s.text).join()).not.toContain(words('eveningForecast'));
    await go('week', 0);
    const [, , today, tomorrow] = tab.course.says;
    expect(today.text).toContain(words('eveningForecast'));
    expect(tomorrow.value).toBe('–');
    expect(tomorrow.text).not.toContain(words('eveningForecast'));
    expect(tomorrow.text).toContain(words('notYet'));
  });

  it('has only what was measured without a source, and the hint to choose one', async () => {
    const { tab, go } = shown({ source: false });
    await go('day', 1);
    expect(tab.offset).toBe(0);
    expect(tab.noSource.said).toContain(words('noSource'));
    await go('week', 0);
    expect(legendOf(tab.course.root)).toBe('Measured');
    expect(tab.hits.children).toEqual([]);
  });

  it('keeps the box about the last 30 days whatever period is chosen, with the value of the sensor', async () => {
    const { tab, go } = shown();
    await go('day', 0);
    const box = tab.hits.said;
    // The sensor has round(0.137 * 100, 1) and is shown without a decimal.
    expect(box).toContain('14\u00a0%');
    for (const [kind, offset] of [['day', -3], ['week', -1], ['month', 0], ['year', 0]]) {
      await go(kind, offset);
      expect(tab.hits.said, kind).toBe(box);
    }
  });

  it('counts exactly a quarter off as close, more as far, and neither for a day that does not count', () => {
    const day = (forecast, measured, left = null) => ({ left_out: left, forecast, measured });
    const days = [day(12.5, 10), day(7.5, 10), day(12.51, 10), day(0.01, 0), day(null, null, 'missing')];
    expect(hitsOf({ window: 30, days, error: 0.2, bias: 0 })).toMatchObject({ counted: 4, close: 2, far: 2, incomplete: 1 });
  });

  it('marks recalculated days beside real ones and names their source', async () => {
    const { tab, go } = shown({ again: '2026-06-16' });
    await go('week', 0);
    expect(marked(tab.course.chart)).toHaveLength(1);
    expect(legendOf(tab.course.root)).toContain(words('recalculated'));
    expect(tab.lines.said).toContain('Weather data by Open-Meteo.com');
    expect(tab.course.says[0].text).toContain(words('recalculatedForecast'));
    expect(tab.course.says[1].text).toContain(words('eveningForecast'));
    await go('day', -2);
    expect(marked(tab.course.chart).length).toBeGreaterThan(0);
    expect(tab.course.text.textContent).toContain('recalculated');
  });

  it('has neither mark nor attribution without recalculated days', async () => {
    const { tab, go } = shown();
    for (const [kind, offset] of [['week', 0], ['month', 0], ['year', 0], ['day', -2]]) {
      await go(kind, offset);
      expect(marked(tab.course.chart), kind).toEqual([]);
      expect(tab.lines.said, kind).not.toContain('Open-Meteo');
    }
  });
});
