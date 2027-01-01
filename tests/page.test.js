// The page in the sidebar, in Node: the verdict, the periods, the charts, the
// maps of the shade, its texts, and whose arrangement is drawn.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { placeOf } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { arrangedConfig, isArranged, withoutArrangement } from '../custom_components/bright_side/frontend/config.js';
import { courseOf, curveOf, hitsOf } from '../custom_components/bright_side/frontend/page-course.js';
import { topOf } from '../custom_components/bright_side/frontend/page-parts.js';
import { energiesOf, loadPeriod, spanOf, tableOf } from '../custom_components/bright_side/frontend/page-periods.js';
import { reviewOf, verdictOf } from '../custom_components/bright_side/frontend/page-review.js';
import { frameOf, lettersOf, mapOf, reachOf, summaryOf } from '../custom_components/bright_side/frontend/page-sky.js';
import { PAGE_STYLE } from '../custom_components/bright_side/frontend/page-style.js';
import { PAGE_LANGUAGES, pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { LANGUAGES } from '../custom_components/bright_side/frontend/text.js';
import { blockedAt, cellsOf } from '../custom_components/bright_side/frontend/values.js';
import { GABLE, STRINGS } from './card_plants.js';

const MINUTE = 60_000;
const PLACE = { latitude: 51.5, longitude: 0 };
const START = Date.UTC(2026, 5, 12);
const cells = cellsOf(GABLE);
const key = (surface, label) => JSON.stringify([surface, label]);

/** A day until `hour`; `watts(cell, hour)` is what a panel delivers, null for no value. */
function insight(hour, watts, { of = cells, shading = null, up = true, over = false, live = true } = {}) {
  const steps = hour * 12;
  const series = Object.fromEntries(of.map((c) => [c.power, Array.from({ length: steps }, (_, i) => watts(c, i / 12))]));
  return {
    cells: of,
    day: { start: START, steps, series },
    shading,
    blocked: new Map(),
    values: {
      time: START + hour * 60 * MINUTE, up, over,
      watts: new Map(of.map((c) => [c.key, live ? watts(c, hour) : null])),
    },
  };
}
const review = (data, faults = {}) => reviewOf(data, new Map(Object.entries(faults)), PLACE);
const weakOnly = (label, from, to, low = 40) => (c, hour) =>
  (hour < 6 ? 0 : c.surface.id === 'south_roof' && c.label === label && hour >= from && hour < to ? low : 200);

describe('the verdict', () => {
  it('praises a day on which everything ran well', () => {
    const data = insight(12, (c, h) => (h < 6 ? 0 : 200));
    const result = review(data);
    expect(result).toMatchObject({ total: 11, compared: 11, good: 11, reports: 11, looks: [] });
    expect(verdictOf(result, data.values)).toEqual({ title: ['allWell', { count: 11 }], text: ['nobodyWeak'], state: 'ok' });
  });

  it('names a panel that was weak for half an hour, and when', () => {
    const data = insight(14, weakOnly('1.2', 10, 11));
    const result = review(data);
    expect(result.looks).toMatchObject([{ cell: { key: key('south_roof', '1.2') }, now: false, own: 40, best: { value: 200 } }]);
    expect(new Date(result.looks[0].time).getUTCHours()).toBe(10);
    expect(verdictOf(result, data.values)).toMatchObject({ state: 'hint', title: ['someWell', { good: 10, count: 11 }], text: ['oneLooks', { count: 1 }] });
  });

  it('does not mind a cloud of a quarter of an hour', () => {
    expect(review(insight(14, weakOnly('1.2', 10, 10.25))).looks).toEqual([]);
  });

  it('agrees with the card about the present', () => {
    expect(review(insight(14, weakOnly('1.2', 14, 15))).looks).toMatchObject([{ now: true, own: 40 }]);
  });

  it('excuses shade that is known, also where only the place beside it was learned', () => {
    const data = insight(14, weakOnly('1.2', 10, 11));
    const sun = (az, el) => `${az}/${el}`;
    const everywhere = Object.fromEntries(Array.from({ length: 36 }, (_, a) => [sun(a, 9), 0.8]));
    const shading = { azimuth: 10, elevation: 6, panels: [{ surface: 'south_roof', panel: '1.2', blocked: everywhere }] };
    expect(blockedAt(shading, { azimuth: 140, elevation: 50 }).get(key('south_roof', '1.2'))).toBe(0);
    expect(review({ ...data, shading }).looks).toEqual([]);
  });

  it('says nothing at night, in the dark and without single panels', () => {
    const night = insight(3, () => 0, { up: false });
    expect(verdictOf(review(night), night.values)).toEqual({ state: 'none', title: ['noVerdictYet'], text: ['beforeSunrise'] });
    const dim = insight(12, () => 20);
    expect(verdictOf(review(dim), dim.values)).toMatchObject({ state: 'none', title: ['noVerdictYet'], text: ['tooDarkYet'] });
    const dull = insight(23, () => 20, { up: false, over: true });
    expect(verdictOf(review(dull), dull.values)).toMatchObject({ state: 'none', title: ['noVerdictToday'] });
    const strings = insight(12, () => 2000, { of: cellsOf(STRINGS) });
    expect(verdictOf(review(strings), strings.values)).toMatchObject({ state: 'none', title: ['noSingles'] });
  });

  it('keeps the verdict of the day after sunset', () => {
    const data = insight(23, weakOnly('1.2', 10, 12), { up: false, over: true, live: false });
    expect(verdictOf(review(data), data.values)).toMatchObject({ state: 'hint', title: ['someWell', { good: 10, count: 11 }] });
  });

  it('counts only what had light', () => {
    const data = insight(12, (c) => (c.surface.id === 'north_roof' ? 10 : 200));
    expect(verdictOf(review(data), data.values)).toMatchObject({ state: 'ok', title: ['allComparedWell', { count: 9 }], text: ['othersTooDark', { count: 2 }] });
  });

  it('finds a panel without a value, and tells lost from never there', () => {
    const gone = (until) => (c, h) => (c.key === key('garage', '1') && h >= until ? null : 200);
    expect(review(insight(12, gone(11))).looks).toMatchObject([{ silent: 'now' }]);
    expect(review(insight(12, gone(0))).looks).toMatchObject([{ silent: 'today' }]);
  });

  it('has no verdict when all sensors are gone in full sun', () => {
    const data = insight(12, () => 200, { live: false });
    const result = review(data);
    expect(result).toMatchObject({ reports: 0, mute: true });
    expect(verdictOf(result, data.values)).toMatchObject({ state: 'problem', title: ['noValues'] });
    // At dusk the inverters go to sleep, and that is no fault.
    expect(review(insight(20, () => 200, { live: false }))).toMatchObject({ reports: 11, mute: false });
  });

  it('shows a fault of days, without inventing a comparison for today', () => {
    const night = insight(3, () => 0, { up: false });
    const result = review(night, { south_roof: ['2.1'] });
    expect(result.looks).toMatchObject([{ cell: { label: '2.1' }, fault: true }]);
    expect(verdictOf(result, night.values)).toEqual({ state: 'hint', title: ['noVerdictYet'], text: ['oneLooks', { count: 1 }] });
  });

  it('misses a surface that is measured as a whole, and only that one', () => {
    const strings = cellsOf(STRINGS);
    const gone = insight(12, (c) => (c === strings[0] ? null : 2000), { of: strings });
    const result = review(gone);
    expect(result.looks).toMatchObject([{ cell: { key: strings[0].key }, silent: 'today' }]);
    expect(verdictOf(result, gone.values)).toMatchObject({ state: 'hint', text: ['oneSurfaceLooks', { count: 1 }] });
    // At dusk it sleeps, and when nobody reports that is said once.
    expect(review(insight(20, (c) => (c === strings[0] ? null : 5), { of: strings })).looks).toEqual([]);
    expect(review(insight(12, () => null, { of: strings }))).toMatchObject({ mute: true, looks: [] });
  });

  it('does not judge before the day was read, nor without a connection', () => {
    const data = insight(12, (c, h) => (h < 6 ? 0 : 200));
    const result = review(data);
    expect(verdictOf(result, data.values, { settled: false })).toMatchObject({ state: 'none', title: ['checking'] });
    expect(verdictOf(result, data.values, { offline: true })).toMatchObject({ state: 'problem', title: ['offlineTitle'] });
  });
});

describe('the periods', () => {
  it('are whole local days, also when the clocks change', () => {
    const now = Date.UTC(2026, 2, 30, 10);
    const { from, to } = spanOf(now, 1, 'Europe/London');
    expect(new Date(from).toISOString()).toBe('2026-03-29T00:00:00.000Z');
    expect(new Date(to).toISOString()).toBe('2026-03-29T23:00:00.000Z');
  });

  it('add up hourly means and count the days with values', () => {
    const at = (day, hour) => START + (day * 24 + hour) * 60 * MINUTE;
    const rows = { a: [{ start: at(0, 12), mean: 500 }, { start: at(2, 12), mean: 250 }, { start: at(2, 23), mean: 0 }] };
    const { days, energy } = energiesOf(rows, ['a', 'b'], { from: START, to: at(3, 0) });
    expect(days).toBe(2);
    expect(energy.get('a')).toBeCloseTo(0.75);
    expect(energy.get('b')).toBeNull();
  });

  it('ask the recorder once a day, and again after an error', async () => {
    const callWS = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue({});
    const hass = { callWS, config: { time_zone: 'UTC' } };
    const now = Date.UTC(2026, 5, 12, 9);
    await expect(loadPeriod(hass, ['x'], 7, now)).rejects.toThrow('busy');
    await loadPeriod(hass, ['x'], 7, now);
    await loadPeriod(hass, ['x'], 7, now + 60 * MINUTE);
    expect(callWS).toHaveBeenCalledTimes(2);
    await loadPeriod(hass, ['x'], 7, now + 24 * 60 * MINUTE);
    expect(callWS).toHaveBeenCalledTimes(3);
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
  it('put measured and expected on the same quarters', () => {
    const at = (h) => new Date(START + h * 60 * MINUTE).toISOString();
    const curve = curveOf({ [at(5)]: 0, [at(6.25)]: 100, [at(6.5)]: 200, [at(20)]: 0 });
    const day = { start: START, steps: 79, series: { a: Array.from({ length: 79 }, (_, i) => (i >= 75 ? 60 : 0)) } };
    const course = courseOf(curve, day, ['a']);
    expect(course).toHaveLength(4);
    expect(course.map((s) => s.expected)).toEqual([null, 100, 200, null]);
    expect(course[1].measured).toBe(60);
    expect(courseOf(new Map())).toEqual([]);
  });

  it('say how the forecast leans', () => {
    const days = [{ left_out: null }, { left_out: 'curtailed' }, { left_out: 'missing' }, { left_out: null }];
    expect(hitsOf({ window: 30, days, error: 0.1, bias: 0.05 })).toMatchObject({ counted: 2, throttled: 1, incomplete: 1, leans: 'high' });
    expect(hitsOf({ window: 30, days, error: 0.1, bias: -0.05 }).leans).toBe('low');
    expect(hitsOf({ window: 30, days, error: 0.1, bias: 0.01 }).leans).toBe('even');
    expect(hitsOf({ window: 30, days: [], error: null, bias: null })).toMatchObject({ counted: 0, leans: null });
  });

  it('end at a round number', () => {
    expect([0, 0.7, 1.2, 950, 5900, 6000].map(topOf)).toEqual([1, 0.8, 1.5, 1000, 6000, 6000]);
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
    expect(placeOf('', true)).toEqual({ tab: 'today', plantId: null });
    expect(placeOf('/panels', false)).toEqual({ tab: 'panels', plantId: null });
    expect(placeOf('/shade/abc', false)).toEqual({ tab: 'shade', plantId: 'abc' });
    expect(placeOf('/constructor', true).tab).toBe('today');
    expect(placeOf('/setup', true).tab).toBe('setup');
    expect(placeOf('/setup', false).tab).toBe('today');
    // What the tab was called before; somebody may have a bookmark.
    expect(placeOf('/arrange/abc', true)).toEqual({ tab: 'setup', plantId: 'abc' });
    expect(placeOf('/arrange', false).tab).toBe('today');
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
    expect([...new Set(sizes)].sort()).toEqual(['13px', '15px', '18px']);
    expect(PAGE_STYLE).toContain('--primary-color: var(--bs-panel)');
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
