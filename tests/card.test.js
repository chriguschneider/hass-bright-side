// The card in Node: configuration, the values of the day and version sync.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  BrightSideCard, CARD_TAG, CARD_VERSION, cellsOf, weakOf,
} from '../custom_components/bright_side/frontend/bright-side-card.js';
import { validateConfig } from '../custom_components/bright_side/frontend/config.js';
import {
  daylight, energyOf, fromStatistics, loadDay, midnight, numberOf, resample, sunAt,
} from '../custom_components/bright_side/frontend/day.js';
import { LANGUAGES, textFor } from '../custom_components/bright_side/frontend/text.js';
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

  it.each([
    [{ surfaces: [] }, /surfaces/],
    [{ surfaces: { Roof: { columns: 0 } } }, /columns/],
    [{ surfaces: { Roof: { move: 3 } } }, /move/],
    [{ surfaces: { Roof: { panels: { 1.1: [1] } } } }, /1\.1/],
    [{ surfaces: { Roof: { panels: { 1.1: [1, 1.5] } } } }, /1\.1/],
    [{ obstacles: {} }, /list/],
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

  it('compares a panel with the best one of its own surface', () => {
    const cells = cellsOf(GABLE);
    const watts = new Map(cells.map((c) => [c.key, c.surface.name === 'North roof' ? 60 : 300]));
    watts.set(cells[1].key, 100);
    watts.set(cells[2].key, null);
    expect([...weakOf(cells, watts).weak]).toEqual([cells[1].key]);
    // Too little light to call anything weak.
    const dim = new Map(cells.map((c, i) => [c.key, i ? 40 : 5]));
    expect(weakOf(cells, dim)).toMatchObject({ compared: false, weak: new Set() });
  });
});

describe('summary', () => {
  const summary = (watts) => {
    const card = new BrightSideCard();
    card._cells = cellsOf(GABLE);
    card._words = textFor('en');
    const all = new Map(card._cells.map((c, i) => [c.key, watts(i)]));
    return card._summary({ energy: false, watts: all, kwh: new Map(), ...weakOf(card._cells, all) }).join(' ');
  };

  it('does not call silent panels equal', () => {
    expect(summary(() => 300)).toBe('All panels of a surface deliver about the same.');
    expect(summary((i) => (i ? 300 : null))).toBe('1 panel reports no value.');
    expect(summary((i) => (i > 1 ? 300 : i ? 20 : null))).toMatch(/^1 panel delivers clearly less .* 1 panel reports no value\.$/);
    expect(summary(() => null)).toBe('No panel reports a value.');
  });
});

describe('values', () => {
  it('reads power in watts, whatever the unit', () => {
    const state = (s, unit) => ({ state: s, attributes: { unit_of_measurement: unit } });
    expect(numberOf(state('1.5', 'kW'))).toBe(1500);
    expect(numberOf(state('12', '%'))).toBe(12);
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

  it('adds up energy and finds the light hours', () => {
    const day = { start, steps: 5, series: { a: [0, null, 1200, 1200, 0], b: [0, 0, 0, 0, 0] } };
    expect(energyOf(day, 'a')).toBeCloseTo(0.2);
    expect(energyOf(day, 'gone')).toBeNull();
    expect(daylight(day, ['a', 'b'])).toEqual({ first: 2, last: 3 });
    expect(daylight(day, ['b'])).toBeNull();
    expect(daylight(null, ['a'])).toBeNull();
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
          : { 'sensor.b': [{ s: '2', lu: begin / 1000 }], 'binary_sensor.c': [{ s: 'on', lu: begin / 1000 }] };
      },
    };
    const day = await loadDay(hass, { power: ['sensor.a', 'sensor.b'], irradiance: [], shade: ['binary_sensor.c'] }, now);
    expect(asked).toEqual([
      ['recorder/statistics_during_period', ['sensor.a', 'sensor.b']],
      ['history/history_during_period', ['sensor.b', 'binary_sensor.c']],
    ]);
    expect(day.series).toEqual({ 'sensor.a': [5, null], 'sensor.b': [2000, 2000], 'binary_sensor.c': [1, 1] });
    expect(new Date(day.end).toISOString()).toBe('2026-01-11T00:00:00.000Z');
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
    const sensors = { power: ['sensor.a', 'sensor.b'], irradiance: [], shade: [] };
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
    const day = await loadDay(hass, { power: ['sensor.a', 'sensor.b'], irradiance: [], shade: [] }, new Date(begin + 300_000));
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
