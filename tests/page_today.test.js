// The first tab with sensors for energy, in Node: what flows now, the status,
// the power left over, the tiles, and that nothing changes without a sensor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSidePage } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { EnergyTab } from '../custom_components/bright_side/frontend/page-energy.js';
import { aboutUsual } from '../custom_components/bright_side/frontend/page-energy-model.js';
import { verdictOf } from '../custom_components/bright_side/frontend/page-review.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { tileLink, tilesOf } from '../custom_components/bright_side/frontend/page-today-energy.js';
import { leftOverOf, nowOf, powerStatus } from '../custom_components/bright_side/frontend/page-today-model.js';
import { TodayTab } from '../custom_components/bright_side/frontend/page-today.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const HOUR = 3_600_000;
const TODAY = '2026-06-13';
const START = Date.parse(`${TODAY}T00:00:00Z`);
const NOW = START + 14 * HOUR + 20 * 60_000;
const TOMORROW = START + 24 * HOUR;
const words = pageTextFor('en');
const iso = (time) => new Date(time).toISOString();

const NOTHING = {
  house: null, grid: false, battery: false, percent: false, capacity: false, reserve: false, buy: null, sell: null,
  plant_cost: false, plant_since: null,
};
const FULL = {
  house: 'sensor', grid: true, battery: true, percent: true, capacity: true, reserve: true, buy: 'number', sell: 'number',
  plant_cost: false, plant_since: null,
};

// The sun covers the house, charges the battery and feeds in.
const SUNNY = {
  sun: 3500, house: 900, imported: 0, exported: 800, charged: 1800, discharged: 0, from_sun: 900, from_battery: 0, from_grid: 0,
  percent: 64, capacity: 10_000, reserve: 15, buy: 0.3, sell: 0.08,
};
// Night: the house runs on the battery.
const NIGHT = { ...SUNNY, sun: 0, house: 600, exported: 0, charged: 0, discharged: 600, from_sun: 0, from_battery: 600, percent: 48 };
const EMPTY = { ...NIGHT, discharged: 0, from_battery: 0, imported: 600, from_grid: 600, percent: 15 };

const expected = ({ left = 6000, exported = 1000, usual = 5 } = {}) => ({
  hours: Array.from({ length: 48 }, (_, i) => ({
    start: iso(START + i * HOUR), sun: 500, house: 900, percent: null, imported: null, exported: i >= 35 && i < 41 ? exported : 0,
  })),
  usual: { today: { weekdays: 5, recent: 7 }, tomorrow: { weekdays: usual, recent: usual } },
  full_at: iso(START + 16 * HOUR), empty_at: null, until: iso(START + 48 * HOUR), left_over: { today: 0, tomorrow: left },
});

const FLOW = { sun: 1000, house: 800, imported: 100, exported: 200, charged: 150, discharged: 50, from_sun: 650, from_battery: 50, from_grid: 100 };
const answer = (more = {}, set = FULL) => ({
  set, missing: [], late: [], statistics: { available: true, missing: [] }, currency: 'CHF', now: SUNNY,
  today: {
    hours: Array.from({ length: 15 }, (_, i) => ({ start: iso(START + i * HOUR), ...FLOW, percent: 40 + i, buy: 0.3, sell: 0.08 })),
    sums: { ...Object.fromEntries(Object.entries(FLOW).map(([k, v]) => [k, v * 15])), cost: 0.45, earned: 0.3, saved: 3 },
  },
  expected: expected(), period: { first: '2025-01-01', days: [], sums: {} }, paid_off: null, ...more,
});

const storage = () => {
  const kept = new Map();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), kept };
};

beforeEach(() => {
  fakeDom(vi);
  vi.stubGlobal('localStorage', storage());
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('what flows now', () => {
  it('divides what the sun gives into house, battery and grid', () => {
    const now = nowOf(answer(), NOW);
    expect(now).toMatchObject({ mode: 'sun', head: 3500, usual: 900 });
    expect(now.rows.map((r) => [r.key, r.value])).toEqual([['rowHouse', 900], ['rowBattery', 1800], ['rowToGrid', 800]]);
    expect(now.split.map((p) => p.tone)).toEqual(['sun', 'battery', 'grid']);
  });

  it('says where the power of the house comes from when the sun gives too little', () => {
    const night = nowOf(answer({ now: NIGHT }), NOW);
    expect(night).toMatchObject({ mode: 'house', head: 600 });
    // The sun that gives nothing is not a row.
    expect(night.rows.map((r) => [r.key, r.value])).toEqual([['rowFromBattery', 600], ['rowFromGrid', 0]]);
    const dull = nowOf(answer({ now: { ...SUNNY, sun: 300, from_sun: 300, from_grid: 600, imported: 600, exported: 0, charged: 0 } }), NOW);
    expect(dull.rows.map((r) => r.key)).toEqual(['rowSun', 'rowBattery', 'rowFromGrid']);
    expect(nowOf(answer({ now: EMPTY }), NOW).rows.map((r) => [r.key, r.value])).toEqual([['rowBattery', 0], ['rowFromGrid', 600]]);
  });

  it('has only the rows of what is set up, and never 0 for what is not known', () => {
    const grid = nowOf(answer({ now: { ...SUNNY, charged: null, discharged: null } }, { ...FULL, battery: false, percent: false }), NOW);
    expect(grid.rows.map((r) => r.key)).toEqual(['rowHouse', 'rowToGrid']);
    const unknown = nowOf(answer({ now: { ...NIGHT, house: null, from_battery: null, from_grid: null } }), NOW);
    expect(unknown.head).toBeNull();
    expect(unknown.split).toBeNull();
    expect(unknown.rows.every((r) => r.value !== 0)).toBe(true);
    const charge = nowOf(answer({}, { ...NOTHING, percent: true }), NOW);
    expect(charge.rows).toEqual([{ part: 'battery', key: 'rowBattery', value: undefined, tone: 'battery' }]);
  });
});

describe('the status', () => {
  const review = { total: 11, compared: 11, good: 11, mute: false, looks: [] };
  const verdict = (power, more = {}, over = false) => verdictOf({ ...review, ...more }, { over }, { info: {}, power });

  it('says that the sun covers the house, and that the battery is empty', () => {
    expect(powerStatus(answer())).toEqual({ state: 'ok', title: 'sunCovers', text: ['andCharging'], quip: 'quipGrid' });
    expect(powerStatus(answer({ now: { ...SUNNY, charged: 0 } })).text).toEqual([]);
    expect(powerStatus(answer({ now: EMPTY }))).toEqual({ state: 'notice', title: 'batteryEmpty', text: ['onGrid'], quip: 'quipDead' });
    expect(powerStatus(answer({ now: NIGHT }))).toBeNull();
    expect(powerStatus(answer({}, NOTHING))).toBeNull();
  });

  it('does not call a battery empty that keeps a high reserve', () => {
    const at = (percent, reserve) => powerStatus(answer({ now: { ...EMPTY, percent, reserve } }));
    expect(at(90, 90)).toEqual({ state: 'ok', title: 'batteryKeeps', text: ['onGrid'], quip: 'quipResting' });
    expect(at(20, 20).title).toBe('batteryEmpty');
    expect(at(0, null).title).toBe('batteryEmpty');
    expect(at(95, 90)).toBeNull();
  });

  it('says neither of a sensor that is silent or late', () => {
    expect(powerStatus(answer({ missing: ['house'] }))).toBeNull();
    expect(powerStatus(answer({ late: ['percent'], now: EMPTY }))).toBeNull();
  });

  it('puts a panel that needs somebody first, and then the energy', () => {
    const power = powerStatus(answer());
    expect(verdict(power).title).toEqual(['sunCovers']);
    expect(verdict(power, {}, true).title).toEqual(['sunCovers']);
    expect(verdict(power, { looks: [{}], good: 10 }).title[0]).toBe('someWell');
    expect(verdictOf(review, {}, { info: {}, power, offline: '12:00' }).title[0]).toBe('offlineTitle');
    expect(verdict(null).title[0]).toBe('allWell');
  });
});

describe('the power left over tomorrow', () => {
  const left = (given = answer()) => leftOverOf(given, { today: TODAY, zone: 'UTC' });

  it('is said with what it brings', () => {
    expect(left()).toMatchObject({ wh: 6000, from: TOMORROW + 11 * HOUR, variable: false });
    expect(left().sold).toBeCloseTo(0.48);
    expect(left().used).toBeCloseTo(1.8);
    expect(left(answer({}, { ...FULL, buy: null, sell: null }))).toMatchObject({ sold: null, used: null });
  });

  it('is not said below 2 kWh, without a forecast or against a silent sensor', () => {
    expect(left(answer({ expected: expected({ left: 1999 }) }))).toBeNull();
    expect(left(answer({ expected: expected({ left: null }) }))).toBeNull();
    expect(left(answer({ expected: null }))).toBeNull();
    expect(left(answer({ expected: expected({ usual: 0 }) }))).toBeNull();
    expect(left(answer({ expected: expected({ exported: 0 }) }))).toBeNull();
    for (const part of ['house', 'percent', 'capacity', 'reserve']) {
      expect(left(answer({ missing: [part] }))).toBeNull();
      expect(left(answer({ late: [part] }))).toBeNull();
    }
    // Inverters sleep at night, and tomorrow does not rest on what flows now.
    expect(left(answer({ missing: ['sun'] }))).not.toBeNull();
  });
});

describe('the difference to a usual day', () => {
  it('is none below 5 % or 100 Wh', () => {
    expect(aboutUsual({ used: 983, usual: 1000 })).toBe(true);
    expect(aboutUsual({ used: 9600, usual: 10_000 })).toBe(true);
    expect(aboutUsual({ used: 11_000, usual: 10_000 })).toBe(false);
    expect(aboutUsual({ used: 300, usual: 500 })).toBe(false);
  });
});

/** A page with the answer `given` about today, and its first tab filled. */
function first(given, { quips = false, language = 'en', facades = false } = {}) {
  const page = new BrightSidePage();
  const callWS = vi.fn(async () => given);
  Object.assign(page, {
    words: pageTextFor(language), number: (v, digits = 0) => v.toFixed(digits), clock: (t) => iso(t).slice(11, 16), info: {},
    card: { mayAccept: () => false, highlight: vi.fn() }, quips, facades, plantId: null,
    _hass: { user: { is_admin: true }, language, locale: { language }, config: { time_zone: 'UTC' }, states: {}, callWS, callService: vi.fn() },
    go: (path, textContent, focus, className = '') => Object.assign(new FakeElement('a'), { href: path, textContent, className }),
  });
  if (given) page.keepEnergy(given, TODAY);
  const insight = { plant: { entry_id: 'plant', facades: [] }, settled: true, day: {}, values: {}, shading: null };
  Object.defineProperty(page, 'insight', { value: insight });
  page.review = { total: 11, compared: 11, good: 11, mute: false, looks: [] };
  const tab = new TodayTab(page);
  tab.chart = { update: () => {}, model: { entries: [] }, root: new FakeElement('div') };
  tab.fillDay = () => {};
  page.update = () => tab.update();
  page.update();
  return { page, tab, callWS };
}

describe('the first tab', () => {
  it.each([
    ['without a sensor', answer({}, NOTHING)],
    ['with an integration without the command', null],
  ])('stays as it was %s', (_, given) => {
    const { tab, page } = first(given);
    expect(tab.now.children).toHaveLength(0);
    expect(tab.tiles.hidden).toBe(true);
    expect(tab.looks.children).toHaveLength(0);
    expect(tab.verdict.said).toContain(page.words('allWell', { count: 11 }));
  });

  it('shows what flows, and the reference only with humour and beside the plain sentence', () => {
    const plain = first(answer()).tab;
    expect(plain.now.said).toContain('3.5\u00a0kW');
    expect(plain.now.said).toContain('usual at this time: 900\u00a0W');
    expect(plain.now.said).toContain('Full at 16:00');
    expect(plain.now.said).toContain('CHF\u00a00.08 per kWh');
    expect(plain.verdict.said).toContain(words('sunCovers'));
    expect(plain.verdict.said).not.toContain(words('quipGrid'));
    const funny = first(answer(), { quips: true }).tab;
    expect(funny.verdict.said).toContain(words('quipGrid'));
    expect(funny.verdict.said).toContain(words('sunCovers'));
  });

  it('says nothing flows now once the answer is old', () => {
    const { tab } = first(answer());
    vi.setSystemTime(NOW + 16 * 60_000);
    tab.update();
    expect(tab.now.children).toHaveLength(0);
    expect(tab.verdict.said).not.toContain(words('sunCovers'));
  });

  it('lists the power left over, hides it with "Done" until the next day and calls nothing', () => {
    const { page, tab, callWS } = first(answer());
    expect(tab.looks.said).toContain('Tomorrow from about 11:00, about 6\u00a0kWh will be left over.');
    expect(tab.looks.said).toContain('Sold, that brings CHF\u00a00.48.');
    tab.looks.children[0].find('Done')[0].parentNode.click();
    expect(tab.looks.children).toHaveLength(0);
    expect(tab.note.said).toContain(words('doneUntil'));
    expect(page.leftOver()).toBeNull();
    expect(callWS).not.toHaveBeenCalled();
    expect(page._hass.callService).not.toHaveBeenCalled();
    vi.setSystemTime(NOW + 24 * HOUR);
    const plan = expected();
    plan.hours = plan.hours.map((h) => ({ ...h, start: iso(Date.parse(h.start) + 24 * HOUR) }));
    page.keepEnergy(answer({ expected: plan }), '2026-06-14');
    expect(page.leftOver()).toMatchObject({ wh: 6000 });
  });

  it('keeps "Done" where the browser stores nothing', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } });
    const { page } = first(answer());
    page.setDone();
    expect(page.leftOver()).toBeNull();
  });
});

describe('the tiles', () => {
  const page = {
    words, number: (v, digits = 0) => v.toFixed(digits), facades: false,
    hass: { locale: { language: 'en' }, config: { time_zone: 'UTC' } },
    clock: (t) => iso(t).slice(11, 16), address: (tab) => `/bright-side/${tab}`,
    go: (path, textContent, focus, className) => Object.assign(new FakeElement('a'), { href: path, textContent, className }),
  };
  const keys = (set) => tilesOf(page, answer({}, set), NOW).map((t) => t.key);

  it('are those with sensors', () => {
    expect(keys(FULL)).toEqual(['consumption', 'share', 'battery', 'money']);
    expect(keys({ ...FULL, battery: false, percent: false, buy: null, sell: null })).toEqual(['consumption', 'share']);
    expect(keys({ ...NOTHING, percent: true })).toEqual(['battery']);
    expect(keys(NOTHING)).toEqual([]);
  });

  it('are links with a name that says where they lead', () => {
    for (const tile of tilesOf(page, answer(), NOW)) {
      const link = tileLink(page, tile);
      expect(link.href).toBe('/bright-side/energy');
      expect(link.getAttribute('aria-label')).toContain(tile.title);
      expect(link.getAttribute('aria-label')).toContain('Opens the tab Energy.');
    }
  });
});

describe('the answer about today', () => {
  it('is asked once for the first tab and for Energy', async () => {
    const given = answer();
    const { page, callWS } = first(given);
    await page.askToday(true);
    Object.assign(page, { round: 1, lost: null });
    const energy = new EnergyTab(page);
    energy.update();
    await vi.advanceTimersByTimeAsync(0);
    expect(callWS).toHaveBeenCalledTimes(1);
    expect(energy.data.energy).toBe(given);
  });

  it('is asked again after a failure', async () => {
    const { page, callWS } = first(answer());
    callWS.mockRejectedValueOnce(new Error('broken'));
    await expect(page.askToday(true)).rejects.toThrow('broken');
    await page.askToday();
    expect(callWS).toHaveBeenCalledTimes(2);
  });
});
