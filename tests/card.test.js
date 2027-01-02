// The card in Node: configuration, the values of the day and version sync.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSideCard, CARD_TAG, CARD_VERSION } from '../custom_components/bright_side/frontend/bright-side-card.js';
import { validateConfig } from '../custom_components/bright_side/frontend/config.js';
import {
  atSunrise, barsOf, drawnAzimuth, energyOf, filled, fromStatistics, incidence, lastStep, loadDay, midnight, numberOf, resample,
  sharedDay, staleDays, sunAt, sunDay,
} from '../custom_components/bright_side/frontend/day.js';
import { energyUnit } from '../custom_components/bright_side/frontend/format.js';
import { LANGUAGES, textFor } from '../custom_components/bright_side/frontend/text.js';
import { isDark } from '../custom_components/bright_side/frontend/colors.js';
import { barsAhead, energyBetween, expectedAt, outlookOf } from '../custom_components/bright_side/frontend/outlook.js';
import {
  bestOf, blockedAt, cellsOf, glow, headline, shadeOf, sumOf,
} from '../custom_components/bright_side/frontend/values.js';
import { GABLE, STRINGS } from './card_plants.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('metadata', () => {
  it('keeps CARD_VERSION, package.json and manifest.json in sync', () => {
    expect(CARD_VERSION).toBe(JSON.parse(read('package.json')).version);
    expect(CARD_VERSION).toBe(JSON.parse(read('package-lock.json')).version);
    expect(CARD_VERSION).toBe(JSON.parse(read('custom_components/bright_side/manifest.json')).version);
  });

  it('loads in Node without defining an element', () => {
    expect(CARD_TAG).toMatch(/^[a-z]+(-[a-z]+)+$/);
    expect(globalThis.customCards).toBeUndefined();
    expect(BrightSideCard.getStubConfig()).toEqual({});
  });
});

describe('configuration', () => {
  it('needs nothing', () => {
    expect(validateConfig({ type: 'custom:bright-side-card' })).toEqual({ type: 'custom:bright-side-card' });
    expect(() => validateConfig(undefined)).toThrow();
  });

  it('takes a key without a value as not given', () => {
    expect(validateConfig({ title: null, surfaces: { Roof: null, Wall: { panels: null, columns: 2 } }, obstacles: null }))
      .toEqual({ surfaces: { Wall: { columns: 2 } } });
  });

  it('takes a key without effect', () => {
    expect(validateConfig({ slider: false, look: 'bubble', rotate: 90 })).toEqual({ slider: false, look: 'bubble', rotate: 90 });
  });

  it.each([
    [{ look: 'round' }, /home-assistant, bubble/],
    [{ rotate: 45 }, /0, 90, 180, 270/],
    [{ surfaces: [] }, /surfaces/],
    [{ surfaces: { Roof: { columns: 0 } } }, /columns/],
    [{ surfaces: { Roof: { move: 3 } } }, /move/],
    [{ surfaces: { Roof: { panels: { 1.1: [1] } } } }, /1\.1/],
    [{ surfaces: { Roof: { panels: { 1.1: [1, 1.5] } } } }, /1\.1/],
    [{ obstacles: {} }, /list/],
    [{ hidden_facades: 'South' }, /hidden_facades/],
    [{ hidden_facades: [1] }, /hidden_facades/],
    [{ obstacles: [{ type: 'tree' }] }, /dormer, chimney, window/],
    [{ obstacles: [{ type: 'dormer', row: 1 }] }, /surface/],
    [{ obstacles: [{ type: 'dormer', surface: 'Roof', row: 1, column: 1, width: 0, height: 1 }] }, /above 0/],
    [{ obstacles: [{ type: 'dormer', surface: 'Roof', row: 1, column: 1, width: 1 }] }, /height/],
  ])('explains what is wrong with %j', (config, message) => {
    expect(() => validateConfig(config)).toThrow(message);
  });
});

describe('cells', () => {
  it('has one per panel, or one for a surface without them', () => {
    expect(cellsOf(GABLE)).toHaveLength(11);
    expect(cellsOf(GABLE)[0]).toMatchObject({ label: '1.1', rated: 400 });
    expect(cellsOf(STRINGS)[0]).toMatchObject({ label: null, power: 'sensor.south_string', rated: 2000 });
  });

  const cells = cellsOf(GABLE);
  const watts = new Map(cells.map((c) => [c.key, c.surface.name === 'North roof' ? 60 : 300]));
  watts.set(cells[1].key, 100);
  watts.set(cells[2].key, null);

  it('compares a panel with the best one of its own surface', () => {
    expect([...shadeOf(cells, watts, new Map())]).toEqual([[cells[1].key, 'weak']]);
    expect(bestOf(cells, watts).get('south_roof')).toEqual({ cell: cells[0], value: 300 });
    // Too little light to call anything weak.
    const dim = new Map(cells.map((c, i) => [c.key, i ? 40 : 5]));
    expect(shadeOf(cells, dim, new Map()).size).toBe(0);
  });

  it('knows a shade that was learned, but only as far as it goes', () => {
    const state = (share) => shadeOf(cells, watts, new Map([[cells[1].key, share], [cells[0].key, 0.9]])).get(cells[1].key);
    expect([0.05, 0.4, 0.5, 1].map(state)).toEqual(['weak', 'weak', 'known', 'known']);
  });

  it('looks the learned shade up by the position of the sun', () => {
    const shading = { azimuth: 10, elevation: 6, panels: [{ surface: 'south_roof', panel: '1.1', blocked: { '18/3': 0.4 } }] };
    expect([...blockedAt(shading, { azimuth: 185, elevation: 20 })]).toEqual([[cells[0].key, 0.4]]);
    expect([...blockedAt(shading, { azimuth: 195, elevation: 20 })]).toEqual([[cells[0].key, 0]]);
    expect(blockedAt(shading, { azimuth: 185, elevation: -2 }).size).toBe(0);
    expect(blockedAt(null, { azimuth: 185, elevation: 20 }).size).toBe(0);
  });
});

describe('the sun on a facade', () => {
  const cosine = (degrees) => Math.sin((degrees * Math.PI) / 180);

  it('counts by the angle: grazing is nothing, facing is everything', () => {
    expect([10, 15, 60, 90].map((a) => glow(cosine(a)))).toEqual([0, 0, 1, 1]);
    expect(glow(cosine(35))).toBeGreaterThan(0.4);
    expect(glow(cosine(35))).toBeLessThan(0.6);
    const low = { azimuth: 200, elevation: 10 };
    expect(incidence(low, 200)).toBeCloseTo(Math.cos((10 * Math.PI) / 180));
    expect(incidence(low, 20)).toBe(0);
    expect(incidence({ azimuth: 0, elevation: 90 }, 180, 0)).toBeCloseTo(1);
    expect(incidence({ azimuth: 200, elevation: -1 }, 200)).toBe(0);
  });

  it('is gone behind clouds, however well the wall faces it', () => {
    expect(glow(1, 0)).toBe(0);
    expect(glow(1, 120)).toBeCloseTo(0.5);
    expect(glow(1, 600)).toBe(1);
    // A beam across the wall is weak on it, and full sun all the same.
    expect(glow(0.9, 0.9 * 240)).toBeCloseTo(1);
    // Nobody knows, and the back of a wall is in the shade all the same.
    expect(glow(1, null)).toBeNull();
    expect(glow(0, null)).toBe(0);
  });
});

describe('light and dark', () => {
  it('is read off the background of the card', () => {
    expect(isDark('rgb(28, 28, 28)', false)).toBe(true);
    expect(isDark('rgb(255, 255, 255)', true)).toBe(false);
    expect(isDark('color(srgb 0.1 0.1 0.12)', false)).toBe(true);
    // Transparent or a picture: what Home Assistant says.
    expect(isDark('rgba(0, 0, 0, 0)', false)).toBe(false);
    expect(isDark('rgba(255, 255, 255, 0.1)', true)).toBe(true);
    expect(isDark('', true)).toBe(true);
  });
});

describe('the rest of today', () => {
  const start = Date.UTC(2026, 5, 15, 13);
  const quarter = 900_000;
  const answer = (times) => ({
    minutes: 15, complete: true, times: times.map((n) => new Date(start + n * quarter).toISOString()),
    panels: [{ surface: 's', panel: '1', watts: times.map((n) => 100 * n) }], facades: [{ id: 'f', direct: times.map(() => 50) }],
  });

  it('counts up to the first gap', () => {
    const outlook = outlookOf(answer([0, 1, 2, 4]));
    expect(outlook).toMatchObject({ start, end: start + 3 * quarter });
    expect([...outlook.watts]).toEqual([['["s","1"]', [0, 100, 200]]]);
    expect(outlookOf(answer([]))).toBeNull();
    expect(outlookOf(undefined)).toBeNull();
  });

  it('is complete only when the integration says so and nothing is missing', () => {
    expect(outlookOf(answer([0, 1, 2])).complete).toBe(true);
    expect(outlookOf({ ...answer([0, 1, 2]), complete: false }).complete).toBe(false);
    expect(outlookOf(answer([0, 1, 2, 4])).complete).toBe(false);
  });

  it('tells power at a time and energy between two', () => {
    const outlook = outlookOf(answer([0, 1, 2]));
    const watts = outlook.watts.get('["s","1"]');
    expect(expectedAt(outlook, watts, start + 1.5 * quarter)).toBe(100);
    expect(expectedAt(outlook, watts, start + 2 * quarter)).toBe(150);
    expect(expectedAt(outlook, watts, start + 9 * quarter)).toBe(200);
    expect(expectedAt(outlook, undefined, start)).toBeNull();
    expect(barsAhead(outlook, watts)[new Date(start + quarter).toISOString()]).toBe(100);
    expect(barsAhead(null, undefined)).toEqual({});
    expect(energyBetween(outlook, watts, start, outlook.end)).toBeCloseTo(0.075);
    expect(energyBetween(outlook, watts, start + 1.5 * quarter, start + 2 * quarter)).toBeCloseTo(0.0125);
  });
});

describe('the headline', () => {
  it('fills the bar with what was delivered, of all that is expected', () => {
    expect(headline({ delivered: 3, remaining: 1, tomorrow: 9, over: false })).toEqual({
      share: 0.75, sure: 0.75, left: { key: 'delivered' }, right: { key: 'toCome', value: 1 },
    });
    expect(headline({ delivered: 0, remaining: 0, tomorrow: null, over: false }).share).toBe(0);
  });

  it('is full after sunset and looks ahead', () => {
    expect(headline({ delivered: 4, remaining: 0, tomorrow: 5.6, over: true })).toEqual({
      share: 1, sure: 1, left: { key: 'dayDone' }, right: { key: 'tomorrowAbout', value: 5.6 },
    });
  });

  it('tells what is no estimate for a time ahead', () => {
    expect(headline({ delivered: 6, measured: 3, remaining: 2, tomorrow: 5, over: false })).toEqual({
      share: 0.75, sure: 0.375, left: { key: 'byThen' }, right: { key: 'toCome', value: 2 },
    });
    expect(headline({ delivered: 0, measured: 0, remaining: 2, tomorrow: 5, over: false })).toMatchObject({ share: 0, sure: 0 });
  });

  it('leaves out the rest of the day when it rounds to 0.0 kWh', () => {
    expect(headline({ delivered: 3, remaining: 0.04, tomorrow: 9, over: false }).right).toBeNull();
    expect(headline({ delivered: 3, remaining: 0.04, tomorrow: 9, over: false }).share).toBeCloseTo(3 / 3.04);
    expect(headline({ delivered: 3, remaining: 0.05, tomorrow: 9, over: false }).right).toEqual({ key: 'toCome', value: 0.05 });
  });

  it('invents nothing without a forecast or a recorder', () => {
    expect(headline({ delivered: 4, remaining: null, tomorrow: null, over: false })).toEqual({
      share: null, sure: null, left: { key: 'delivered' }, right: null,
    });
    expect(headline({ delivered: null, remaining: 2, tomorrow: null, over: false }).share).toBeNull();
    expect(headline({ delivered: null, remaining: null, tomorrow: null, over: true })).toMatchObject({ share: null, right: null });
    expect(sumOf([null, 1, undefined, 2])).toBe(3);
    expect(sumOf([null])).toBeNull();
  });
});

describe('values', () => {
  it('reads power in watts, whatever the unit', () => {
    const state = (s, unit) => ({ state: s, attributes: { unit_of_measurement: unit } });
    expect(numberOf(state('1.5', 'kW'))).toBe(1500);
    expect(numberOf(state('12', '%'))).toBe(12);
    expect(numberOf(state('1500', 'Wh'))).toBe(1.5);
    expect(numberOf(state('1.5', 'kWh'))).toBe(1.5);
    for (const s of ['unavailable', 'unknown', '']) expect(numberOf(state(s, 'W'))).toBeNull();
    expect(numberOf(undefined)).toBeNull();
  });
});

describe('the day', () => {
  const zone = 'Europe/London';
  const start = Date.UTC(2026, 5, 15);

  it('starts at midnight of the house, also when the clocks change', () => {
    const at = (iso, tz) => new Date(midnight(new Date(iso), tz)).toISOString();
    expect(at('2026-01-10T15:00:00Z', zone)).toBe('2026-01-10T00:00:00.000Z');
    expect(at('2026-03-29T15:00:00Z', zone)).toBe('2026-03-29T00:00:00.000Z');
    expect(at('2026-10-25T15:00:00Z', zone)).toBe('2026-10-24T23:00:00.000Z');
    expect(at('2026-06-15T03:00:00Z', 'America/New_York')).toBe('2026-06-14T04:00:00.000Z');
    // Half an hour more or less, midnight twice, and a day without one.
    expect(at('2026-10-04T05:00:00Z', 'Australia/Lord_Howe')).toBe('2026-10-03T13:30:00.000Z');
    expect(at('2026-04-05T05:00:00Z', 'Australia/Lord_Howe')).toBe('2026-04-04T13:00:00.000Z');
    for (const when of ['2026-11-01T04:10:00Z', '2026-11-01T05:10:00Z', '2026-11-01T20:00:00Z']) {
      expect(at(when, 'America/Havana')).toBe('2026-11-01T04:00:00.000Z');
    }
    expect(at('2026-03-08T20:00:00Z', 'America/Havana')).toBe('2026-03-08T05:00:00.000Z');
  });

  it('puts statistics on their step', () => {
    const rows = [{ start: start + 300_000, mean: 12 }, { start: start + 9e9, mean: 1 }, { start, mean: null }];
    expect(fromStatistics(rows, start, 3)).toEqual([null, 12, null]);
  });

  it('averages state changes over time', () => {
    const s = start / 1000;
    const changes = [{ s: '100', lu: s }, { s: '200', lu: s + 150 }, { s: 'unavailable', lu: s + 300 }, { s: '1', lu: s + 600 }];
    expect(resample(changes, start, 4)).toEqual([150, null, 1, 1]);
    expect(resample([{ s: '0.1', lu: s - 900 }], start, 1, 1000)).toEqual([100]);
    expect(resample([{ s: 'off', lu: s }, { s: 'on', lu: s + 300 }], start, 2)).toEqual([0, 1]);
  });

  it('adds up energy, also over a gap in the values', () => {
    const day = { start, steps: 5, series: { a: [0, null, 1200, 1200, 0], b: [null, null, 1200, null, null] } };
    // The gap counts as the 600 W between its neighbours: 3000 W for 5 minutes.
    expect(energyOf(day, 'a')).toBeCloseTo(0.25);
    expect(energyOf(day, 'a', 2)).toBeCloseTo(0.05);
    // Before the first and after the last value nothing is added.
    expect(energyOf(day, 'b')).toBeCloseTo(0.1);
    expect(energyOf(day, 'b', 2)).toBeNull();
    expect(energyOf(day, 'gone')).toBeNull();
    expect(energyOf(null, 'a')).toBeNull();
    expect(filled([null, 3, null, null, 6, null])).toEqual([null, 3, 4, 5, 6, null]);
    expect(lastStep(day, ['a', 'b'])).toBe(4);
    expect(lastStep(day, ['b', 'gone'])).toBe(2);
    expect(lastStep(null, ['a'])).toBe(-1);
  });

  it('remembers what was expected at sunrise', () => {
    const day = { start, series: { f: [9, null, 7, null, 5], late: [null, null, null, null, 4], never: [] } };
    const rise = start + 3.5 * 300_000;
    expect(atSunrise(day, 'f', rise)).toBe(7);
    expect(atSunrise(day, 'late', rise)).toBe(4);
    expect(atSunrise(day, 'never', rise)).toBeNull();
    expect(atSunrise(day, 'f', null)).toBeNull();
    expect(atSunrise(null, 'f', rise)).toBeNull();
  });

  it('makes bars of a quarter of an hour, measured and expected', () => {
    const quarter = (n) => start + n * 900_000;
    const day = { start, steps: 10, series: {
      a: [1, 2, 3, null, null, null, 4, null, 8, null], b: [10, 10, 10, null, null, null, null, 20, 20, null],
    } };
    const forecast = Object.fromEntries([1, 2, 3, 4].map((n) => [new Date(quarter(n)).toISOString(), 100 * n]));
    const bars = barsOf(day, ['a', 'b'], quarter(0) + 60_000, quarter(5), forecast);
    expect(bars.map((b) => [b.time, b.ahead])).toEqual([0, 1, 2, 3, 4].map((n) => [quarter(n), ![0, 2].includes(n)]));
    // A quarter nobody measured stays empty; the forecast is not a measurement.
    expect(bars.map((b) => b.value)).toEqual([12, null, expect.closeTo(6 + 58 / 3, 5), 300, 400]);
    expect(barsOf(day, ['a'], quarter(3), quarter(4))[0].value).toBeNull();
  });

  it('asks the statistics first and the history for the rest', async () => {
    const asked = [];
    const now = new Date(Date.UTC(2026, 0, 10, 0, 10));
    const begin = Date.UTC(2026, 0, 10);
    const hass = {
      config: { time_zone: zone },
      states: { 'sensor.b': { state: '1', attributes: { unit_of_measurement: 'kW' } } },
      callWS: async (message) => {
        asked.push([message.type, message.statistic_ids ?? message.entity_ids]);
        return message.type.startsWith('recorder')
          ? { 'sensor.a': [{ start: begin, mean: 5 }] }
          : { 'sensor.b': [{ s: '2', lu: begin / 1000 }], 'sensor.c': [{ s: '1', lu: begin / 1000 }] };
      },
    };
    const day = await loadDay(hass, { power: ['sensor.a', 'sensor.b'], irradiance: [], forecast: ['sensor.c'] }, now);
    expect(asked).toEqual([
      ['recorder/statistics_during_period', ['sensor.a', 'sensor.b']],
      ['history/history_during_period', ['sensor.b', 'sensor.c']],
    ]);
    expect(day.series).toEqual({ 'sensor.a': [5, null], 'sensor.b': [2000, 2000], 'sensor.c': [1, 1] });
    expect(new Date(day.end).toISOString()).toBe('2026-01-11T00:00:00.000Z');
  });

  it.each([['2026-03-29', 23], ['2026-06-15', 24], ['2026-10-25', 25]])('ends at the next midnight: %s has %i hours', async (when, hours) => {
    const hass = { config: { time_zone: zone }, states: {}, callWS: async () => ({}) };
    const day = await loadDay(hass, { power: [], irradiance: [] }, new Date(`${when}T15:00:00Z`));
    expect((day.end - day.start) / 3_600_000).toBe(hours);
  });

  it('reads only the last hour when it continues a day', async () => {
    const begin = Date.UTC(2026, 0, 10);
    const asked = [];
    const hass = {
      config: { time_zone: zone },
      states: {},
      callWS: async (message) => {
        const from = Date.parse(message.start_time);
        asked.push([message.type.split('/')[0], (from - begin) / 300_000]);
        return message.type.startsWith('recorder')
          ? { 'sensor.a': [{ start: from, mean: 7 }] }
          : { 'sensor.b': [{ s: '3', lu: from / 1000 }] };
      },
    };
    const sensors = { power: ['sensor.a', 'sensor.b'], irradiance: [] };
    const first = await loadDay(hass, sensors, new Date(begin + 100 * 300_000));
    const next = await loadDay(hass, sensors, new Date(begin + 101 * 300_000), first);
    expect(asked).toEqual([['recorder', 0], ['history', 0], ['recorder', 88], ['history', 88]]);
    expect(next.series['sensor.a']).toHaveLength(101);
    expect(next.series['sensor.a'][0]).toBe(7);
    expect(next.series['sensor.a'][88]).toBe(7);
    expect(next.series['sensor.b']).toEqual(new Array(101).fill(3));
    // The next day starts anew.
    const tomorrow = await loadDay(hass, sensors, new Date(begin + 290 * 300_000), next);
    expect(tomorrow.steps).toBe(2);
    expect(asked.at(-1)).toEqual(['history', 288]);
  });

  it('reads from midnight what it knows nothing of, and takes it from the statistics once they are there', async () => {
    const begin = Date.UTC(2026, 0, 10);
    const asked = [];
    let written = false;
    const hass = {
      config: { time_zone: zone },
      states: {},
      callWS: async ({ type, start_time: time, statistic_ids: ids }) => {
        const from = Date.parse(time);
        asked.push([type.split('/')[0], (from - begin) / 300_000]);
        return written && ids ? { 'sensor.a': [{ start: from, mean: 7 }] } : {};
      },
    };
    const sensors = { power: ['sensor.a'], irradiance: [] };
    const early = await loadDay(hass, sensors, new Date(begin + 100 * 300_000));
    expect(early.series).toEqual({});
    written = true;
    asked.length = 0;
    const next = await loadDay(hass, sensors, new Date(begin + 101 * 300_000), early);
    expect(asked).toEqual([['recorder', 0]]);
    expect(next.history).toEqual([]);
    expect(next.series['sensor.a'][0]).toBe(7);
  });

  it('reads the whole day also when it was marked as old while an answer was on its way', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 10, 12) });
    const begin = Date.UTC(2026, 0, 10);
    const asked = [];
    let release;
    let held = false;
    const hass = {
      config: { time_zone: zone },
      states: {},
      callWS: async ({ start_time: from }) => {
        asked.push((Date.parse(from) - begin) / 300_000);
        if (held) await new Promise((resolve) => (release = resolve));
        return { 'sensor.stale': [{ start: Date.parse(from), mean: 5 }] };
      },
    };
    const sensors = { power: ['sensor.stale'], irradiance: [] };
    await sharedDay(hass, sensors);
    held = true;
    staleDays();
    const pending = sharedDay(hass, sensors);
    staleDays();
    release();
    await pending;
    held = false;
    await sharedDay(hass, sensors);
    expect(asked).toEqual([0, 0, 0]);
    vi.useRealTimers();
  });

  it('keeps the statistics when the history is not there', async () => {
    const begin = Date.UTC(2026, 0, 10);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const hass = {
      config: { time_zone: zone },
      states: {},
      callWS: async (message) => {
        if (message.type.startsWith('history')) throw new Error('unknown command');
        return { 'sensor.a': [{ start: begin, mean: 5 }] };
      },
    };
    const day = await loadDay(hass, { power: ['sensor.a', 'sensor.b'], irradiance: [] }, new Date(begin + 300_000));
    expect(day.series).toEqual({ 'sensor.a': [5] });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  // Values of engine/sun.py for the same moments; the two must not drift.
  it.each([
    [[2026, 5, 21, 12], 179.1097, 61.9328],
    [[2026, 11, 31, 8], 126.6096, -1.5364],
    [[2026, 2, 20, 17], 256.6891, 10.4268],
  ])('puts the sun where the engine does: %j', (when, azimuth, elevation) => {
    const sun = sunAt(Date.UTC(...when), 51.5, 0);
    expect(sun.azimuth).toBeCloseTo(azimuth, 3);
    expect(sun.elevation).toBeCloseTo(elevation, 3);
  });
});

describe('the day of the sun', () => {
  const HOUR = 3_600_000;
  const on = (when, latitude, longitude = 0, hour = 12) => {
    const start = Date.parse(`${when}T00:00:00Z`) - longitude * 240_000;
    return { start, sun: sunDay(start + hour * HOUR, start, start + 24 * HOUR, latitude, longitude) };
  };

  it('rises and sets when the almanac says so', () => {
    // Greenwich, 21 June 2026: 03:43 and 20:21 UTC; 21 December: 08:04, 15:53.
    for (const [when, rise, set] of [['2026-06-21', 3.72, 20.36], ['2026-12-21', 8.06, 15.89]]) {
      const { start, sun } = on(when, 51.48);
      expect((sun.rise - start) / HOUR).toBeCloseTo(rise, 1);
      expect((sun.set - start) / HOUR).toBeCloseTo(set, 1);
      expect(sun.path[0].time).toBe(sun.rise);
      expect(sun.path.at(-1).time).toBe(sun.set);
    }
  });

  it('knows day and night', () => {
    expect(on('2026-06-21', 51, 0, 12).sun.up).toBe(true);
    expect(on('2026-06-21', 51, 0, 23).sun.up).toBe(false);
  });

  it('never ends or never begins beyond the polar circles', () => {
    const { start, sun } = on('2026-06-21', 70);
    expect(sun).toMatchObject({ up: true, rise: null, set: null, from: start, to: start + 24 * HOUR });
    expect(on('2026-12-21', 70).sun).toMatchObject({ up: false, from: null, path: [] });
  });

  it('is still the day before while the sun sets after midnight', () => {
    // At 65.5° in June the sun is down for an hour only, around 0:00.
    const start = Date.UTC(2026, 5, 21, 0);
    const late = sunDay(start + 0.1 * HOUR, start, start + 24 * HOUR, 65.5, -15);
    expect(late.up).toBe(true);
    expect(late.rise).toBeLessThan(start);
    expect(late.set).toBeGreaterThan(start);
  });

  it('spreads a day out on which the sun passes overhead', () => {
    const { sun } = on('2026-03-20', 1);
    const during = (from, to) => sun.path.filter((p) => p.azimuth > from && p.azimuth < to).length * 5;
    // Minutes the sun spends between south-east and south-west.
    expect(during(135, 225)).toBeGreaterThan(60);
    // Elsewhere it is drawn where it is.
    const when = Date.UTC(2026, 5, 21, 9);
    expect(drawnAzimuth(when, 47, 8)).toBe(sunAt(when, 47, 8).azimuth);
    expect(Math.abs(drawnAzimuth(Date.UTC(2026, 2, 20, 8), 1, 0) - sunAt(Date.UTC(2026, 2, 20, 8), 1, 0).azimuth)).toBeLessThan(10);
  });
});

describe('the edge of the tile', () => {
  it('finds a point while a dialog draws the card smaller than it is', () => {
    const card = new BrightSideCard();
    const element = (scale) => ({
      offsetWidth: 400, clientLeft: 1, clientTop: 1, getBoundingClientRect: () => ({ left: 10, top: 20, width: 400 * scale }),
    });
    card._parts = { card: element(1) };
    expect(card._onCard({ x: 111, y: 71 })).toEqual({ x: 100, y: 50 });
    card._parts = { card: element(0.5) };
    expect(card._onCard({ x: 60.5, y: 45.5 })).toEqual({ x: 100, y: 50 });
  });
});

describe('the night', () => {
  const HOUR = 3_600_000;
  const start = Date.UTC(2026, 5, 15);
  const cardAt = (time) => {
    vi.useFakeTimers({ now: time });
    const card = new BrightSideCard();
    Object.assign(card, { _config: {}, _words: textFor('en'), _hass: { states: {}, config: { latitude: 51.5, longitude: 0, time_zone: 'UTC' } } });
    card._take(GABLE);
    return card;
  };
  afterEach(() => vi.useRealTimers());

  it.each([['before the day', 1, 0], ['after the day', 23, 0], ['in the light', 12, 11]])('misses nothing while the day is not there: %s', (_, hour, missing) => {
    const card = cardAt(start + hour * HOUR);
    let cells;
    card._parts = { picture: { root: { classList: { toggle: vi.fn() } }, setCells: (values) => (cells = values), setBar: vi.fn() } };
    card._renderHouse(card._values());
    expect([...cells.values()].filter((c) => c.state === 'unknown')).toHaveLength(missing);
  });

  it('asks for the new day at midnight, also while an answer is on its way', () => {
    const card = cardAt(start + 24 * HOUR + 50);
    for (const name of ['_renderStale', '_renderHead', '_renderHouse', '_renderRim', 'dispatchEvent']) card[name] = vi.fn();
    Object.assign(card, { _build: () => true, _day: { start, end: start + 24 * HOUR, steps: 288, series: {} }, _loading: true });
    card._render();
    expect([card._day, card._again]).toEqual([null, true]);
  });

  it('does not take the day that is over for the new one', async () => {
    vi.useFakeTimers({ now: start + 24 * HOUR - 30_000 });
    const hass = { states: {}, config: { time_zone: 'UTC' }, callWS: vi.fn(async () => ({})) };
    const sensors = { power: ['sensor.midnight'], irradiance: [] };
    expect((await sharedDay(hass, sensors)).start).toBe(start);
    const { length } = hass.callWS.mock.calls;
    await sharedDay(hass, sensors);
    expect(hass.callWS.mock.calls).toHaveLength(length);
    vi.setSystemTime(start + 24 * HOUR + 50);
    expect((await sharedDay(hass, sensors)).start).toBe(start + 24 * HOUR);
  });
});

describe('reading anew', () => {
  it('goes on after something went wrong', async () => {
    const card = new BrightSideCard();
    card._hass = {};
    card._load = vi.fn().mockRejectedValueOnce(new Error('broken')).mockResolvedValue();
    await expect(card._refresh()).rejects.toThrow('broken');
    await card._refresh();
    expect(card._load).toHaveBeenCalledTimes(2);
  });
});

describe('pop-ups', () => {
  const HOUR = 3_600_000;
  const start = Date.UTC(2026, 5, 15);
  const plant = { ...GABLE, entry_id: 'plant', forecast: { today: 'sensor.today', remaining_today: 'sensor.rest', tomorrow: 'sensor.tomorrow' } };
  const watt = (value) => ({ state: String(value), attributes: { unit_of_measurement: 'W' } });

  /** A card at 13:00 with every panel at 200 W since 8:00, the second at 60 W. */
  const cardWith = (extra = {}, admin = true) => {
    const card = new BrightSideCard();
    card._config = {};
    card._words = textFor('en');
    card._take(plant);
    const { power: second } = card._cells[1];
    const states = Object.fromEntries(card._cells.map((c) => [c.power, watt(c.power === second ? 60 : 200)]));
    card._hass = {
      language: 'en', user: { is_admin: admin }, config: { latitude: 51.5, longitude: 0, time_zone: 'UTC' }, callWS: vi.fn(async () => null),
      states: {
        ...states, 'sensor.south': { state: '300', attributes: {} },
        'sensor.today': { state: '30', attributes: { unit_of_measurement: 'kWh', watts: {} } },
        'sensor.rest': { state: '12.34', attributes: { unit_of_measurement: 'kWh' } },
        'sensor.tomorrow': { state: '25', attributes: { unit_of_measurement: 'kWh' } }, ...extra,
      },
    };
    const steps = 13 * 12;
    const flat = (value) => Array.from({ length: steps }, (_, i) => (i < 96 ? 0 : value));
    card._day = { start, end: start + 24 * HOUR, steps, series: {
      ...Object.fromEntries(card._cells.map((c) => [c.power, flat(c.power === second ? 60 : 200)])), 'sensor.today': new Array(steps).fill(33),
    } };
    card._shading = { azimuth: 10, elevation: 6, panels: [] };
    card._render = vi.fn();
    card._sun = card._sunDay(Date.now());
    return card;
  };
  const rows = (model) => Object.fromEntries(model.rows);

  it.each([[13], [23]])('tell about today, at %i:00', (hour) => {
    vi.useFakeTimers({ now: start + hour * HOUR });
    const card = cardWith();
    const model = card._model({ today: true });
    expect(model.title).toBe('Today');
    expect(rows(model)).toEqual({
      Delivered: '10.3\u00a0kWh', ...(hour === 13 ? { 'Still to come': 'about 12.3\u00a0kWh' } : {}),
      'Estimated this morning': '33.0\u00a0kWh', Tomorrow: 'about 25.0\u00a0kWh',
    });
    expect(model.chart.label).toMatch(/^Course of the day, highest value 2,060\u00a0W/);
    // What nobody measured or expects is unknown, and never zero.
    const { slots, now } = model.chart;
    const low = (s) => sunAt(s.time + 450_000, 51.5, 0).elevation < 5;
    expect(slots.every((s) => s.measured !== null || s.unknown !== low(s))).toBe(true);
    expect(slots.filter((s) => s.measured === null && low(s)).length).toBeGreaterThan(0);
    expect(now === null).toBe(hour === 23);
    vi.useRealTimers();
  });

  it('leave out "Still to come" below 0.05 kWh', () => {
    vi.useFakeTimers({ now: start + 13 * HOUR });
    const near = cardWith({ 'sensor.rest': { state: '0.04', attributes: { unit_of_measurement: 'kWh' } } });
    expect(rows(near._model({ today: true }))).not.toHaveProperty('Still to come');
    const enough = cardWith({ 'sensor.rest': { state: '0.05', attributes: { unit_of_measurement: 'kWh' } } });
    expect(rows(enough._model({ today: true }))).toHaveProperty('Still to come');
    vi.useRealTimers();
  });

  it('tell about a panel, and about a shade nobody knows', () => {
    vi.useFakeTimers({ now: start + 13 * HOUR });
    const card = cardWith();
    const [first, second] = card._cells;
    expect(card._model({ cell: first.key })).toMatchObject({
      title: 'South roof 1.1', note: '',
      rows: [['Now', '200\u00a0W'], ['Today', '1.00\u00a0kWh'], ['Best panel of this surface', '200\u00a0W (1.1)'], ['Shade', 'none']],
    });
    const weak = card._model({ cell: second.key });
    expect(rows(weak).Shade).toBe('not known yet');
    expect(weak.note).toMatch(/less than its neighbours right now/);
    expect(weak.buttons.map((b) => b.name)).toEqual(['more', 'forget', 'accept']);

    const { azimuth, elevation } = sunAt(Date.now(), 51.5, 0);
    const bin = `${Math.floor(azimuth / 10)}/${Math.floor(elevation / 6)}`;
    const learned = (share) => {
      card._shading = { azimuth: 10, elevation: 6, panels: [{ surface: second.surface.id, panel: second.label, blocked: { [bin]: share } }] };
      return card._model({ cell: second.key });
    };
    expect(rows(learned(0.7)).Shade).toBe('known, 70\u00a0% of the sun');
    expect(learned(0.7).note).toBe('');
    expect(rows(learned(0.2)).Shade).toBe('more than the known 20\u00a0%');
    vi.useRealTimers();
  });

  it('let only administrators correct what was learned', async () => {
    vi.useFakeTimers({ now: start + 13 * HOUR });
    const card = cardWith();
    const { key, surface, label } = card._cells[1];
    card._opened = { cell: key };
    const [, forget, accept] = card._model({ cell: key }).buttons;
    await accept.run();
    expect(card._hass.callWS).toHaveBeenCalledWith({
      type: 'bright_side/shading/accept', entry_id: 'plant', surface: surface.id, panel: label,
    });
    expect(card._note).toMatchObject({ ok: true, text: expect.stringMatching(/^Stored/) });
    card._hass.callWS.mockRejectedValue({ code: 'no_value' });
    card._shading = {};
    await accept.run();
    expect(card._note).toMatchObject({ ok: false, text: expect.stringMatching(/^Not possible/) });
    card._shading = { azimuth: 10, elevation: 6, panels: [] };
    expect(card._model({ cell: key }).mark).toBe('problem');
    // Neither can be taken back, so both ask, and only one of them deletes.
    expect(forget.sure).toMatchObject({ question: 'Learn the shade of South roof 1.2 again?', yes: 'Delete and learn again', harmless: false });
    expect(accept.sure).toMatchObject({ question: 'Is this shade of South roof 1.2 normal?', harmless: true });
    expect(cardWith({}, false)._model({ cell: key }).buttons.map((b) => b.name)).toEqual(['more']);
    vi.useRealTimers();
  });

  it.each([
    ['at night', 23, 'south_roof', false],
    ['in the lowest row of the map, which learns nothing', 4.5, 'north_roof', false],
    ['along the wall', 9, 'balcony', false],
    ['from behind', 6, 'south_roof', false],
    ['in front of it', 6, 'north_roof', true],
    ['in front of it', 13, 'south_roof', true],
  ])('ask about a shade only when it can be measured: the sun %s, %f:00, %s', (_, hour, surface, may) => {
    vi.useFakeTimers({ now: start + hour * HOUR });
    const card = cardWith();
    const cell = card._cells.find((c) => c.surface.id === surface);
    expect(card.mayAccept(cell)).toBe(may);
    expect(card._model({ cell: cell.key }).buttons.some((b) => b.name === 'accept')).toBe(may);
    expect(cardWith({}, false).mayAccept(cell)).toBe(false);
    card._shading = null;
    expect(card.mayAccept(cell)).toBe(false);
    vi.useRealTimers();
  });

  it('offer nothing to accept without the sun', () => {
    vi.useFakeTimers({ now: start + 23 * HOUR });
    const card = cardWith();
    expect(card._model({ cell: card._cells[1].key }).buttons.map((b) => b.name)).toEqual(['more', 'forget']);
    vi.useRealTimers();
  });

  it('leave the past alone while the sun is ahead', () => {
    vi.useFakeTimers({ now: start + 13 * HOUR });
    const card = cardWith();
    const times = Array.from({ length: 44 }, (_, i) => new Date(start + 13 * HOUR + i * 900_000).toISOString());
    card._outlook = outlookOf({
      minutes: 15, complete: true, times, facades: [], panels: card._cells.map((c) => ({ surface: c.surface.id, panel: c.label, watts: times.map(() => 100) })),
    });
    card._setRange(Date.now());
    expect(card._range.home).toBe(Date.now());
    expect(card._range.to).toBe(card._sun.to);
    const now = card._values();
    const later = card._values(Date.now() + 2 * HOUR);
    expect(later.measured).toBe(now.delivered);
    expect(later.delivered - now.delivered).toBeCloseTo(card._cells.length * 0.2);
    expect(later.remaining).toBeCloseTo(card._cells.length * 0.9);
    // One that ends before the day knows what comes until then, and no more.
    card._outlook = { ...card._outlook, complete: false };
    const unsure = card._values(Date.now() + 2 * HOUR);
    expect(unsure.delivered).toBe(later.delivered);
    expect(headline(unsure)).toEqual({ share: null, sure: null, left: { key: 'byThen' }, right: null });
    // Without a forecast the present is the end.
    card._outlook = null;
    card._setRange(Date.now());
    expect(card._range.to).toBe(card._range.home);
    vi.useRealTimers();
  });

  it('tell what came of a correction only where it was asked for', async () => {
    vi.useFakeTimers({ now: start + 13 * HOUR });
    const card = cardWith();
    const [first, second] = card._cells;
    card._opened = { cell: second.key };
    const done = card._model({ cell: second.key }).buttons.find((b) => b.name === 'accept').run();
    card._opened = { cell: first.key };
    await done;
    expect(card._model({ cell: first.key })).toMatchObject({ note: '', mark: null });
    vi.useRealTimers();
  });

  it.each([
    ['facade', { facade: 'south' }, { facades: [] }],
    ['panel', { cell: JSON.stringify(['south_roof', '1.1']) }, { surfaces: GABLE.surfaces.slice(1) }],
    ['last surface', { cell: JSON.stringify(['south_roof', '1.1']) }, { surfaces: [] }],
  ])('close when their %s is removed', (_, what, less) => {
    const card = cardWith();
    delete card._render;
    for (const name of ['_renderStale', '_renderHead', '_renderHouse', '_renderRim', '_setRange', 'dispatchEvent']) card[name] = vi.fn();
    card._build = () => card.trouble === null;
    const dialog = { update: vi.fn(), closeDialog: vi.fn(() => (card._dialog = null)) };
    Object.assign(card, { _opened: what, _dialog: dialog });
    card._render();
    expect([dialog.update.mock.calls.length, dialog.closeDialog.mock.calls.length]).toEqual([1, 0]);
    card._take({ ...plant, ...less });
    card._render();
    card._render();
    expect([dialog.update.mock.calls.length, dialog.closeDialog.mock.calls.length]).toEqual([1, 1]);
  });

  it('tell about a facade', () => {
    const model = cardWith()._model({ facade: 'south' });
    expect(model).toMatchObject({ title: 'south', rows: [['Direct sun', '300\u00a0W/m²']] });
  });
});

describe('words', () => {
  it('has every text in every language, with the same values', () => {
    const values = (text) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();
    for (const words of Object.values(LANGUAGES)) {
      expect(Object.keys(words).sort()).toEqual(Object.keys(LANGUAGES.en).sort());
      for (const [key, text] of Object.entries(words)) expect(values(text)).toEqual(values(LANGUAGES.en[key]));
    }
  });

  it('falls back to English', () => {
    expect(textFor('de-CH')('now')).toBe('Jetzt');
    expect(textFor('xx')('panel', { label: '1.2' })).toBe('panel 1.2');
    expect(textFor(undefined)('now')).toBe('Now');
  });
});

describe('one unit for a set of energies', () => {
  const written = (values) => {
    const { unit, digits, of } = energyUnit(values);
    return [unit, ...values.map((v) => of(v)?.toFixed(digits) ?? null)];
  };

  it('is Wh without decimals while the best is below 1 kWh', () => {
    expect(written([0.999, 0.0123])).toEqual(['Wh', '999', '12']);
    expect(written([0, 0])).toEqual(['Wh', '0', '0']);
  });

  it('is kWh with two decimals from there on, and without from 100 kWh', () => {
    expect(written([1, 0.94])).toEqual(['kWh', '1.00', '0.94']);
    expect(written([99.99, 3])).toEqual(['kWh', '99.99', '3.00']);
    expect(written([100, 3.4])).toEqual(['kWh', '100', '3']);
  });

  it('goes by the number as it is written', () => {
    expect(written([0.9996])).toEqual(['kWh', '1.00']);
    expect(written([99.999])).toEqual(['kWh', '100']);
  });

  it('keeps an unknown value unknown', () => {
    expect(written([null, 2])).toEqual(['kWh', null, '2.00']);
    expect(written([null, null])).toEqual(['Wh', null, null]);
    expect(written([])).toEqual(['Wh']);
  });
});

describe('the orange corner', () => {
  const NOON = Date.UTC(2026, 5, 15, 13);
  const SENSOR = 'binary_sensor.south_weak_panel';
  const roof = { ...GABLE.surfaces[0], weak_panel: SENSOR };
  const plant = { ...GABLE, surfaces: [roof, ...GABLE.surfaces.slice(1)] };
  const cells = cellsOf(plant);
  // The second panel of the roof is at 20 % of the best one.
  const low = cells[1];
  const named = { state: 'on', attributes: { panels: [low.label] } };

  /** The card and what it draws on the low panel: at 13:00, or after sunset. */
  function look({ sensor, over = false, onPage = false, listed = [], language = 'en', at = null, value = 40 } = {}) {
    const card = new BrightSideCard();
    Object.assign(card, {
      onPage, _config: {}, _words: textFor(language), _at: at,
      _hass: { states: sensor ? { [SENSOR]: sensor } : {}, config: { latitude: 51.5, longitude: 0, time_zone: 'UTC' } },
    });
    card._take(plant);
    let drawn;
    card._parts = { picture: { root: { classList: { toggle: vi.fn() } }, setCells: (all) => (drawn = all), setBar: vi.fn() } };
    card.setWeak(listed);
    const values = new Map(cells.map((c) => [c.key, c.key === low.key ? value : 200]));
    card._renderHouse({ time: at ?? NOON, up: !over, over, ahead: at > NOON, watts: values, kwh: values, direct: new Map() });
    return { card, ...drawn.get(low.key) };
  }
  const popUp = (card) => {
    for (const c of cells) card._hass.states[c.power] = { state: c.key === low.key ? '40' : '200', attributes: {} };
    Object.assign(card, { _day: null, _shading: null, _forecast: {} });
    card._chart = () => null;
    return card._model({ cell: low.key });
  };

  beforeEach(() => vi.useFakeTimers({ now: NOON }));
  afterEach(() => vi.useRealTimers());

  it.each([
    ['en', 'less than its neighbours right now'], ['de', 'gerade weniger als die Nachbarn'],
  ])('is not there for a difference of the moment, said in neutral words (%s)', (language, words) => {
    const { card, state, label } = look({ language, sensor: { state: 'off', attributes: { panels: [] } } });
    expect(state).toBeUndefined();
    expect(label).toMatch(new RegExp(`: 40\\u00a0W, ${words}$`));
    const model = popUp(card);
    expect(model.note.toLowerCase()).toContain(words.toLowerCase());
    expect(model.mark).toBeNull();
  });

  it.each([['en', 'weak for days', /for days/], ['de', 'seit Tagen schwach', /Seit Tagen/]])(
    'is there when the sensor names the panel, and the pop-up says since when (%s)', (language, words, since) => {
      const { card, state, label } = look({ language, sensor: named });
      expect(state).toBe('weak');
      expect(label).toContain(words);
      const model = popUp(card);
      expect(model.note).toMatch(since);
      expect(model.mark).toBe('notice');
    });

  it.each([
    ['after sunset', { over: true }], ['at an earlier time', { at: NOON - 3_600_000 }], ['ahead', { at: NOON + 3_600_000 }],
  ])('stays %s', (_, when) => {
    expect(look({ sensor: named, ...when }).state).toBe('weak');
  });

  it('leaves the words of the moment to the present', () => {
    expect(look({ at: NOON - 3_600_000 }).label).toMatch(/, less than its neighbours$/);
    expect(look({ at: NOON + 3_600_000 }).label).not.toContain('neighbours');
  });

  it('gives way to the sign of a sensor that reports nothing', () => {
    const { state, label } = look({ sensor: named, value: null });
    expect(state).toBe('unknown');
    expect(label).toContain('weak for days');
  });

  it.each([['disabled', undefined], ['unavailable', { state: 'unavailable', attributes: {} }]])(
    'is not there while the sensor is %s', (_, sensor) => {
      for (const over of [false, true]) {
        const { card, state } = look({ sensor, over });
        expect(state).toBeUndefined();
        expect(popUp(card).mark).toBeNull();
      }
    });

  it.each([[false], [true]])('follows the list of the page, also after sunset: %s', (over) => {
    expect(look({ onPage: true, listed: [low.key], over }).state).toBe('weak');
    expect(look({ onPage: true, over }).state).toBeUndefined();
    expect(look({ listed: [low.key], over }).state).toBeUndefined();
  });
});
