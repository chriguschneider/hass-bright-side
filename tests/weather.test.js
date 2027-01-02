// The tab Weather, in Node: what it says about every facade, the thresholds,
// the hours of sun, and when the tab is there at all.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSidePage, placeOf } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import {
  adviceOf, hoursOnFacade, inOrder, isNorth, loadSunshine, sunshineOf, WeatherTab,
} from '../custom_components/bright_side/frontend/page-weather.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const HOUR = 3_600_000;
const QUARTER = HOUR / 4;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 5, 12);
const NOW = START + 12 * HOUR + 5 * 60_000;

/** An outlook from the quarter of 12:00 on with `values` for one facade. */
const ahead = (values, { complete = true, id = 'south' } = {}) => ({
  start: START + 12 * HOUR, length: QUARTER, end: START + 12 * HOUR + values.length * QUARTER, complete, direct: new Map([[id, values]]),
});
const advice = (said) => {
  const outlook = said.direct ? ahead(said.direct, said) : null;
  return adviceOf({ threshold: 200, now: NOW, ...said, outlook, direct: said.direct ?? null });
};
const at = (quarter) => START + 12 * HOUR + quarter * QUARTER;

describe('the sentence of a facade', () => {
  it('follows the shading sensor, also in its dead band', () => {
    // Below the threshold and still on: the sensor holds until 150.
    expect(advice({ demand: true, value: 160 })).toEqual({ kind: 'shade', key: 'adviceShade' });
    // Above the threshold and not yet on: it is not "shade now".
    expect(advice({ demand: false, value: 250 }).kind).toBe('open');
    for (const value of [0, 149, 150, 199, 200, 900, null]) {
      expect(advice({ demand: true, value }).kind).toBe('shade');
      expect(advice({ demand: false, value }).kind).not.toBe('shade');
    }
  });

  it('says until when, by the same dead band', () => {
    expect(advice({ demand: true, value: 300, direct: [300, 180, 160, 140, 300] }))
      .toEqual({ kind: 'shade', key: 'adviceShadeUntil', to: at(3) });
    // The forecast does not see it end, or does not see it at all now.
    expect(advice({ demand: true, value: 300, direct: [300, 300] }).key).toBe('adviceShade');
    expect(advice({ demand: true, value: 300, direct: [100, 0] }).key).toBe('adviceShade');
  });

  it('says from when to when later today', () => {
    expect(advice({ demand: false, value: 0, direct: [0, 0, 199.6, 180, 149, 0] }))
      .toEqual({ kind: 'later', key: 'adviceLaterUntil', from: at(2), to: at(4) });
    expect(advice({ demand: false, value: 0, direct: [0, 0, 250] })).toEqual({ kind: 'later', key: 'adviceLater', from: at(2) });
    // The running quarter is not "later": what is now the sensor has said.
    expect(advice({ demand: false, value: 0, direct: [250, 0, 0] }).key).toBe('adviceOpen');
  });

  it.each([
    ['without a forecast', { value: 0 }, 'adviceNoForecast'],
    ['with a forecast that ends early', { value: 0, direct: [0, 0], complete: false }, 'adviceShort'],
    ['after sunset', { value: 0, over: true }, 'adviceSet'],
    ['without a value', { value: null, direct: [0] }, 'adviceBlind'],
    ['without a threshold', { value: 0, threshold: null }, 'adviceOpenNow'],
  ])('leaves it open %s', (_, said, key) => {
    expect(advice({ demand: false, ...said })).toEqual({ kind: 'open', key });
  });

  it('keeps an answer that is held while there is no value', () => {
    expect(advice({ demand: true, value: null })).toEqual({ kind: 'shade', key: 'adviceHeld' });
  });

  it('knows nothing without the sensor', () => {
    expect(advice({ demand: null, value: 500 })).toEqual({ kind: 'unknown', key: 'adviceNoAnswer' });
    expect(advice({ demand: null, disabled: true, value: 500 }).key).toBe('adviceDisabled');
  });
});

describe('the facades', () => {
  it('come in the order of the sun', () => {
    const facades = [0, 270, 180, 90].map((azimuth) => ({ azimuth }));
    expect(inOrder(facades).map((f) => f.azimuth)).toEqual([90, 180, 270, 0]);
  });

  it('look north within 45° of it', () => {
    expect([0, 45, 315, 350].map(isNorth)).toEqual([true, true, true, true]);
    expect([46, 90, 180, 314].map(isNorth)).toEqual([false, false, false, false]);
  });

  it('have their hours: measured, expected, and unknown never 0', () => {
    const day = { start: START, end: START + DAY, steps: 145, series: { s: Array.from({ length: 145 }, (_, i) => (i < 96 ? null : 100)) } };
    const sun = { from: START + 6.5 * HOUR, to: START + 18.5 * HOUR };
    const { entries, now } = hoursOnFacade({ day, sun, id: 's', outlook: ahead([300, 300, 300, 300, 500, 500, 500, 500]), direct: [300, 300, 300, 300, 500, 500, 500, 500], now: NOW });
    expect(entries).toHaveLength(13);
    expect(entries[0]).toMatchObject({ full: null, pale: null, missing: true });
    expect(entries[2]).toMatchObject({ full: 100, missing: false });
    expect(entries[6]).toMatchObject({ full: 100, current: true });
    expect(entries[7]).toMatchObject({ full: null, pale: 500 });
    expect(entries[8]).toMatchObject({ full: null, pale: null, missing: true });
    expect(now).toBeCloseTo(6.08, 1);
    expect(hoursOnFacade({ day: null, sun, id: 's' })).toBeNull();
    expect(hoursOnFacade({ day, sun: { from: null, to: null }, id: 's' })).toBeNull();
  });
});

describe('the hours of sun', () => {
  const row = (day, change) => ({ start: START + day * DAY, change });

  it('have 30 days, a day without a value being unknown', () => {
    const days = sunshineOf([row(-30, 5), row(-2, 0), row(-1, null)], START - 30 * DAY, 'UTC');
    expect(days).toHaveLength(30);
    expect(days[0]).toEqual({ date: '2026-05-13', hours: 5 });
    expect(days.at(-2).hours).toBe(0);
    expect(days.at(-1)).toEqual({ date: '2026-06-11', hours: null });
  });

  it('are asked of the recorder once a day, and again after an error', async () => {
    const callWS = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue({});
    const hass = { callWS, config: { time_zone: 'UTC' } };
    await expect(loadSunshine(hass, 'sensor.once', NOW)).rejects.toThrow('busy');
    await loadSunshine(hass, 'sensor.once', NOW);
    await loadSunshine(hass, 'sensor.once', NOW + HOUR);
    expect(callWS).toHaveBeenCalledTimes(2);
    expect(callWS.mock.lastCall[0]).toMatchObject({ period: 'day', types: ['change'], statistic_ids: ['sensor.once'] });
    await loadSunshine(hass, 'sensor.once', NOW + DAY);
    expect(callWS).toHaveBeenCalledTimes(3);
  });
});

describe('the tab', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    fakeDom(vi);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const FACADES = [
    { id: 'north', name: 'North wall', azimuth: 0, irradiance: 'sensor.n', shade: 'binary_sensor.n' },
    { id: 'south', name: 'South wall', azimuth: 180, irradiance: 'sensor.s', shade: 'binary_sensor.s' },
  ];
  const ENTITIES = { summer: 'number.summer', winter: 'number.winter', threshold: 'sensor.threshold', sunshine_today: 'sensor.sun' };

  function weather({ language = 'en', admin = true, quips = true, info, facades = FACADES, values = {}, states = {}, call, up = true, day = null, sun = null } = {}) {
    const limits = { min: 50, max: 800, step: 10 };
    const hass = {
      states: {
        'binary_sensor.n': { state: 'off' }, 'binary_sensor.s': { state: 'on' },
        'number.summer': { state: '200', attributes: limits }, 'number.winter': { state: '350', attributes: limits },
        'sensor.threshold': { state: '200' }, 'sensor.sun': { state: '3.25' }, ...states,
      },
      config: { latitude: 51.5, time_zone: 'UTC' }, locale: { language },
      callService: call ?? vi.fn(async () => {}),
      callWS: vi.fn(async () => ({ 'sensor.sun': [{ start: START - DAY, change: 4 }] })),
    };
    const page = {
      words: pageTextFor(language), number: (v, d = 0) => v.toFixed(d), clock: (t) => new Date(t).toISOString().slice(11, 16),
      admin, quips, hass, round: 0, refresh: vi.fn(),
      info: info === undefined ? { entities: ENTITIES, season: { now: 'summer', by: 'calendar' } } : info,
      insight: {
        plant: { facades }, day, sun, outlook: null,
        values: { up, over: false, direct: new Map([['north', 0], ['south', 320]]), ...values },
      },
    };
    const tab = new WeatherTab(page);
    tab.update();
    return { tab, page, hass };
  }
  const quips = (element) => [
    ...(element.className === 'quip' ? [element.textContent] : []),
    ...element.children.flatMap((c) => (c instanceof FakeElement ? quips(c) : [])),
  ];

  it('has one box per facade with its sun, its sentence and one status', () => {
    const { tab } = weather();
    expect(tab.facades.children).toHaveLength(2);
    const [south, north] = tab.facades.children;
    expect(south.said).toContain('South wall');
    expect(south.said).toContain('320\u00a0W/m²');
    expect(south.said).toContain('Shade now.');
    expect(north.said).toContain('0\u00a0W/m²');
    expect(north.said).toContain('Leave it open');
    expect(tab.status.said).toContain('Shade now South wall');
  });

  it('does not make 0 of a missing value', () => {
    const { tab } = weather({ values: { direct: new Map([['north', null]]) }, states: { 'binary_sensor.n': { state: 'unavailable' } } });
    const [south, north] = tab.facades.children;
    expect(south.said).not.toContain('W/m²  ');
    expect(south.said).toContain('unknown');
    expect(north.said).toContain('unknown');
    expect(north.said).not.toContain('0\u00a0W/m²');
  });

  it.each(['en', 'de'])('winks in %s once per box, never instead of the sentence', (language) => {
    const words = pageTextFor(language);
    const { tab } = weather({ language });
    const [south, north] = tab.facades.children;
    expect(quips(south)).toEqual([words('quipEye')]);
    expect(quips(north)).toEqual([words('quipNorth')]);
    expect(south.said).toContain(words('adviceShade'));
    expect(weather({ language, quips: false }).tab.facades.children.flatMap(quips)).toEqual([]);
  });

  it('winks neither at night nor beside a north side in the sun or a facade that is open', () => {
    const night = weather({ up: false, states: { 'binary_sensor.s': { state: 'off' } } });
    expect(night.tab.facades.children.flatMap(quips)).toEqual([]);
    const lit = weather({ values: { direct: new Map([['north', 40], ['south', 320]]) }, states: { 'binary_sensor.s': { state: 'off' } } });
    expect(lit.tab.facades.children.flatMap(quips)).toEqual([]);
  });

  it('marks the threshold of today and names what moves the blinds', () => {
    const { tab, page } = weather();
    expect([...tab.sliders].map(([season, parts]) => [season, parts.tag.hidden, parts.value.textContent, parts.input.value])).toEqual([
      ['summer', false, '200\u00a0W/m²', 200], ['winter', true, '350\u00a0W/m²', 350],
    ]);
    expect(tab.limits.said).toContain(page.words('movesNothing', { entities: 'binary_sensor.n, binary_sensor.s' }));
    expect(tab.limits.said).toContain(page.words('aprilSeptember'));
    expect(tab.sliders.get('summer').input).toMatchObject({ min: 50, max: 800, step: 10, disabled: false });
  });

  it('shows the value while a slider moves and sends it when let go', async () => {
    const { tab, hass } = weather();
    const { input, value, note } = tab.sliders.get('summer');
    input.value = 260;
    input.dispatchEvent(new Event('input'));
    expect(value.textContent).toBe('260\u00a0W/m²');
    expect(hass.callService).not.toHaveBeenCalled();
    // A state that arrives meanwhile does not move the slider back.
    tab.update();
    expect(input.value).toBe(260);
    input.dispatchEvent(new Event('change'));
    await vi.advanceTimersByTimeAsync(0);
    expect(hass.callService).toHaveBeenCalledWith('number', 'set_value', { entity_id: 'number.summer', value: 260 });
    expect(note.said).toContain('Saved.');
    // The state has not caught up yet.
    tab.update();
    expect(value.textContent).toBe('260\u00a0W/m²');
    hass.states['number.summer'] = { state: '260' };
    tab.update();
    expect(value.textContent).toBe('260\u00a0W/m²');
  });

  it('goes back and says why when it cannot be changed', async () => {
    const { tab } = weather({ call: vi.fn(async () => Promise.reject({ message: 'Value out of range' })) });
    const { input, value, note } = tab.sliders.get('summer');
    input.value = 900;
    input.dispatchEvent(new Event('change'));
    await vi.advanceTimersByTimeAsync(0);
    expect(note.said).toContain('Not saved: Value out of range');
    expect([value.textContent, input.value]).toEqual(['200\u00a0W/m²', 200]);
  });

  it('shows the values only to who may not change them', () => {
    const { tab } = weather({ admin: false });
    expect([...tab.sliders.values()].map((p) => [p.input, p.value.textContent])).toEqual([
      [null, '200\u00a0W/m²'], [null, '350\u00a0W/m²'],
    ]);
  });

  it('turns the months around south of the equator, and names the season entity', () => {
    const south = weather();
    south.page.hass.config.latitude = -30;
    south.tab.sliders.clear();
    south.tab.limits.says = null;
    south.tab.update();
    expect(south.tab.limits.said.indexOf('October to March')).toBeLessThan(south.tab.limits.said.indexOf('April to September'));
    const own = weather({ info: { entities: ENTITIES, season: { now: 'winter', by: 'entity' } }, states: { 'sensor.threshold': { state: '350' } } });
    expect(own.tab.limits.said).toContain('As your season entity says');
    expect(own.tab.sliders.get('summer').tag.hidden).toBe(true);
  });

  it('asks the page anew when the season has changed since', () => {
    const { tab, page } = weather({ states: { 'sensor.threshold': { state: '350' } } });
    tab.update();
    expect(page.refresh).toHaveBeenCalledTimes(1);
  });

  it('shows today and the days before, with the unknown ones', async () => {
    const { tab } = weather();
    await vi.advanceTimersByTimeAsync(0);
    expect(tab.sun.said).toContain('3.3\u00a0h');
    expect(tab.sun.said).toContain('4.0\u00a0h');
    expect(tab.sun.said).toContain('1 of 30');
    const none = weather({ states: { 'sensor.sun': { state: 'unknown' } } });
    expect(none.tab.sun.said).toContain('unknown');
  });

  it('does without what an older integration does not tell', () => {
    const { tab, page } = weather({ info: { plants: [] } });
    expect(tab.facades.children).toHaveLength(2);
    expect(tab.limits.said).toContain(page.words('needsRestart'));
    expect(tab.sun.said).toContain(page.words('needsRestart'));
    expect(tab.facades.said).toContain('Shade now.');
  });

  it('is there only for a plant with a facade, and a bookmark without one leads to Today', () => {
    expect(placeOf('/weather', false).tab).toBe('weather');
    const replaced = [];
    vi.stubGlobal('history', { state: null, replaceState: (_, __, path) => replaced.push(path) });
    const page = new BrightSidePage();
    const insight = { settled: true, values: { up: true, over: false }, plant: { facades: [] } };
    Object.assign(page, {
      card: { insight, trouble: null, stale: null }, tab: 'weather', words: pageTextFor('en'), notice: new FakeElement('div'),
      main: new FakeElement('main'), place: new FakeElement('div'), content: new FakeElement('div'), before: new FakeElement('div'),
      classList: { toggle: vi.fn() }, _hass: { themes: {} }, judge: () => ({ looks: [], mute: false, compared: 0, total: 0 }), showTabs: vi.fn(),
    });
    page.update();
    expect(page.facades).toBe(false);
    expect(replaced).toEqual(['/bright-side/today']);
  });

  const LIT = {
    day: { start: START, end: START + DAY, steps: 145, series: { 'sensor.s': Array(145).fill(100) } },
    sun: { from: START + 6 * HOUR, to: START + 18 * HOUR },
  };
  const areaOf = (tab) => tab.facades.children[0].children.at(-1).children[0];
  const press = (area, key) => area.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key }));

  it('does not draw the charts anew only because a moment has passed', () => {
    const { tab } = weather(LIT);
    const area = areaOf(tab);
    press(area, 'ArrowRight');
    vi.advanceTimersByTime(20_000);
    tab.update();
    expect(areaOf(tab)).toBe(area);
    expect(tab.picked.get('south')).toBe(0);
  });

  it('keeps a picked hour when the chart that is replaced loses the focus', async () => {
    const { tab, page } = weather(LIT);
    await vi.advanceTimersByTimeAsync(0);
    const old = areaOf(tab);
    const oldSun = tab.sun.children[0].children[2].children[0];
    press(old, 'ArrowRight');
    press(oldSun, 'ArrowRight');
    page.insight.values.direct.set('south', 400);
    page.hass.states['sensor.sun'] = { state: '3.5' };
    tab.update();
    expect(areaOf(tab)).not.toBe(old);
    old.dispatchEvent(new Event('blur'));
    oldSun.dispatchEvent(new Event('blur'));
    expect([...tab.picked]).toEqual([['south', 0], ['sun', 0]]);
  });

  it('is updated for entities the card does not watch', () => {
    const { tab } = weather();
    expect(tab.watches).toEqual(expect.arrayContaining(['binary_sensor.s', 'number.summer', 'sensor.sun']));
  });
});
