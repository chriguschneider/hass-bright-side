// Solar → Shade: the year on the house and the box of one panel, in Node.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hoursOfShade } from '../custom_components/bright_side/frontend/page-sky.js';
import { stateOf } from '../custom_components/bright_side/frontend/page-panel-box.js';
import { ShadeTab } from '../custom_components/bright_side/frontend/page-shade.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { sunAt } from '../custom_components/bright_side/frontend/day.js';
import { cellsOf } from '../custom_components/bright_side/frontend/values.js';
import { GABLE } from './card_plants.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 5, 12);
const PLACE = { latitude: 51.5, longitude: 0, time_zone: 'UTC' };
const grid = { azimuth: 10, elevation: 6 };
const south = { azimuth: 180, tilt: 35 };
const day = { from: START, to: START + 24 * 60 * MINUTE };
const cells = cellsOf(GABLE);
const key = (surface, label) => JSON.stringify([surface, label]);
const clock = (time) => new Date(time).toISOString().slice(11, 16);

/** The bin of the sun at a time of the day, in minutes. */
const binAt = (minutes) => {
  const sun = sunAt(START + minutes * MINUTE, PLACE.latitude, PLACE.longitude);
  return `${Math.floor(sun.azimuth / 10)}/${Math.floor(sun.elevation / 6)}`;
};
/** A map with this share wherever the sun stands between two times of the day. */
const shadeBetween = (from, to, share = 0.6) => {
  const map = {};
  for (let minute = from; minute < to; minute += 10) map[binAt(minute)] = share;
  return map;
};
const hours = (blocked) => hoursOfShade(blocked, south, grid, PLACE, day).map((s) => s.map(clock));

describe('the hours of shade of a day', () => {
  it('are none without a learned shade, or a slight one', () => {
    expect(hours({})).toEqual([]);
    expect(hours(shadeBetween(600, 900, 0.05))).toEqual([]);
  });

  it('are one span, from the first moment to the end of the last', () => {
    const [[from, to], ...more] = hours(shadeBetween(15 * 60, 16 * 60));
    expect(more).toEqual([]);
    expect(from <= '15:00' && to >= '16:00').toBe(true);
  });

  it('are two spans, and never more, the longest ones in the order of the day', () => {
    const two = hours({ ...shadeBetween(8 * 60, 9 * 60), ...shadeBetween(15 * 60, 17 * 60) });
    expect(two).toHaveLength(2);
    expect(two[0][0] < two[1][0]).toBe(true);
    const three = { ...shadeBetween(7 * 60, 8 * 60), ...shadeBetween(11 * 60, 13 * 60), ...shadeBetween(15 * 60, 17 * 60) };
    expect(hours(three)).toHaveLength(2);
    expect(hours(three)[0][0] > '09:00').toBe(true);
  });

  it('do not close a gap nobody has learned', () => {
    const whole = shadeBetween(11 * 60, 14 * 60);
    expect(hours(whole)).toHaveLength(1);
    delete whole[binAt(12 * 60 + 30)];
    expect(hours(whole)).toHaveLength(2);
  });

  it('are none while the sun is behind the panel', () => {
    const wall = hoursOfShade(shadeBetween(15 * 60, 17 * 60), { azimuth: 90, tilt: 90 }, grid, PLACE, day);
    expect(wall).toEqual([]);
  });
});

describe('the state of a panel', () => {
  const base = { kwh: 1, hours: [], judged: true, alone: false };
  const look = (kind) => ({ kind, days: 4, loss: 0.58 });

  it('begins with what needs somebody', () => {
    expect(stateOf({ ...base, look: look('nothing'), hours: [['1', '2']] })).toMatchObject({ kind: 'notice', title: ['nothingFor', { days: 4 }] });
    expect(stateOf({ ...base, look: look('weak') })).toMatchObject({ title: ['weakForDays'], text: ['weakDo', { value: 58 }] });
  });

  it('says healthy only of a panel that was compared', () => {
    expect(stateOf(base)).toMatchObject({ kind: 'ok', title: ['runsWell'], healthy: true });
    expect(stateOf({ ...base, hours: [['a', 'b']] }).title).toEqual(['healthyShaded', { from: 'a', to: 'b', then: undefined, until: undefined }]);
    expect(stateOf({ ...base, hours: [['a', 'b'], ['c', 'd']] }).title[0]).toBe('healthyShadedTwo');
    expect(stateOf({ ...base, judged: false, hours: [['a', 'b']] })).toMatchObject({ kind: 'unknown', title: ['shaded', expect.anything()], healthy: false });
    expect(stateOf({ ...base, judged: false }).title).toEqual(['noVerdictYet']);
    expect(stateOf({ ...base, judged: false, alone: true })).toBeNull();
    expect(stateOf({ ...base, kwh: null }).title).toEqual(['noData']);
  });
});

describe('the view Shade', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START + 12 * 60 * MINUTE });
    fakeDom(vi);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const everywhere = shadeBetween(0, 24 * 60);
  /** `years`: cell key -> year of the integration; `map` is what every panel has learned. */
  const page = ({ years = {}, map = everywhere, admin = true, may = true, quips = true, correct } = {}) => {
    const shading = {
      ...grid,
      panels: cells.map((c) => ({ surface: c.surface.id, panel: c.label, blocked: map, ...(c.key in years ? { year: years[c.key] } : {}) })),
    };
    const at = {
      words: pageTextFor('en'), number: String, clock, admin, quips, go: () => null, address: () => '', hass: { config: PLACE },
      info: { needs: [], compared: 11, total: 11 }, review: { looks: [] },
      insight: { plant: GABLE, cells, shading, settled: true, values: { kwh: new Map(cells.map((c) => [c.key, 1.5])) } },
      card: {
        mayAccept: () => may,
        question: () => null,
        correct: correct ?? vi.fn(async () => ({ ok: true, text: 'Stored.' })),
      },
    };
    const tab = new ShadeTab(at);
    tab.update();
    return { at, tab };
  };
  const cellOf = (tab, surface, label) => tab.house.picture.cells.get(key(surface, label));
  const year = (blocked, learned = 1) => ({ blocked, learned });

  it('writes the share of the year on every panel, and darkens it', () => {
    const { tab } = page({ years: { [key('south_roof', '1.1')]: year(0.27), [key('south_roof', '1.2')]: year(1), [key('south_roof', '1.3')]: year(0.004), [key('garage', '1')]: null } });
    expect(cellOf(tab, 'south_roof', '1.1').value.textContent).toBe('27\u00a0%');
    expect(cellOf(tab, 'south_roof', '1.2').value.textContent).toBe('100\u00a0%');
    expect(cellOf(tab, 'south_roof', '1.3').value.textContent).toBe('–');
    expect(cellOf(tab, 'garage', '1').value.textContent).toBe('');
    expect(cellOf(tab, 'south_roof', '1.1').element.classList.contains('tinted')).toBe(true);
    expect(tab.average.textContent).toBe('42\u00a0% on average');
  });

  it.each([[0, true], [0.49, true], [0.5, false], [1, false]])('is pale with %s of the year learned: %s', (learned, pale) => {
    const own = key('south_roof', '1.1');
    const { tab } = page({ years: { [own]: year(0.2, learned) } });
    const { element } = cellOf(tab, 'south_roof', '1.1');
    expect(element.classList.contains('pale')).toBe(pale);
    expect(element.attributes['aria-label'].includes('not fully known yet')).toBe(pale);
  });

  it('works with an integration that sends no year', () => {
    const { tab } = page();
    expect(cellOf(tab, 'south_roof', '1.1').value.textContent).toBe('');
    expect(tab.average.textContent).toBe('');
    expect(tab.box.facts.said).not.toContain('Shade over the year');
    expect(tab.chosen).toBe(cells[0].key);
  });

  it('begins with the panel with the most shade, and stays with it', () => {
    const { at, tab } = page({ years: { [key('south_roof', '1.1')]: year(0.1), [key('garage', '2')]: year(0.4) } });
    expect(tab.chosen).toBe(key('garage', '2'));
    expect(tab.box.title.textContent).toBe('Garage 2');
    at.insight.shading.panels[0].year = year(0.9);
    tab.update();
    expect(tab.chosen).toBe(key('garage', '2'));
  });

  it('has panels as buttons that choose: pressed, announced, and the focus stays', () => {
    const { tab } = page();
    const { element } = cellOf(tab, 'south_roof', '1.2');
    const { root } = tab.house.picture;
    root.closest = () => element;
    element.focus();
    root.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' }));
    expect(tab.box.title.textContent).toBe('South roof 1.2');
    expect(element.attributes['aria-pressed']).toBe('true');
    expect(cellOf(tab, 'south_roof', '1.1').element.attributes['aria-pressed']).toBe('false');
    expect(tab.said.textContent).toBe('South roof 1.2 chosen, its details follow the house.');
    expect(FakeElement.focused).toBe(element);
  });

  it('tells about the panel in the box, with the map, its legend and its words', () => {
    const { tab } = page({ years: { [cells[0].key]: year(0.27, 0.3) } });
    expect(tab.box.state.said).toMatch(/Healthy, in the shade from about \d\d:\d\d to \d\d:\d\d\s+The dark side/);
    expect(tab.box.facts.said).toContain('Best panel of this surface');
    expect(tab.box.facts.said).toContain('27\u00a0%, not fully known yet');
    expect(tab.box.map.said).toContain('not learned yet');
    expect(tab.box.map.said).toContain('positions learned');
  });

  it('has the quip nowhere else', () => {
    const slight = shadeBetween(0, 24 * 60, 0.05);
    expect(page({ map: slight }).tab.box.state.said).not.toContain('The dark side');
    expect(page({ quips: false }).tab.box.state.said).not.toContain('The dark side');
  });

  it('shows the explanation, and no house of zeros, while nothing is learned', () => {
    const { tab } = page({ map: {}, years: { [cells[0].key]: year(0, 0) } });
    expect([tab.empty.hidden, tab.content.hidden, tab.house.picture]).toEqual([false, true, null]);
  });

  it.each([['This is normal shade', 'accept'], ['Learn again', 'forget']])('%s works as before, and the number follows', async (text, action) => {
    const correct = vi.fn(async () => {
      at.insight.shading = { ...at.insight.shading, panels: at.insight.shading.panels.map((p) => ({ ...p, year: year(0.5) })) };
      return { ok: true, text: 'Done.' };
    });
    const { at, tab } = page({ years: { [cells[0].key]: year(0.27) }, correct });
    tab.box.actions.press(text);
    await vi.advanceTimersByTimeAsync(0);
    expect(correct).toHaveBeenCalledWith(cells[0], action);
    expect(cellOf(tab, 'south_roof', '1.1').value.textContent).toBe('50\u00a0%');
    expect(tab.box.note.said).toContain('Done.');
  });

  it('says why a correction failed', async () => {
    const { tab } = page({ correct: vi.fn(async () => ({ ok: false, text: 'Not possible right now.' })) });
    tab.box.actions.press('Learn again');
    await vi.advanceTimersByTimeAsync(0);
    expect(tab.box.note.said).toContain('Not possible right now.');
  });

  it('offers others no button', () => {
    expect(page({ admin: false, may: false }).tab.box.actions.children).toEqual([]);
  });
});
