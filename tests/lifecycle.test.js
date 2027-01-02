// Card, editor and page coming and going: what they start ends with them, and
// an answer that is late does no harm.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSideCard } from '../custom_components/bright_side/frontend/bright-side-card.js';
import { BrightSideCardEditor } from '../custom_components/bright_side/frontend/bright-side-card-editor.js';
import { BrightSidePage } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { PLANT_CHANGED } from '../custom_components/bright_side/frontend/changes.js';
import { Arrange } from '../custom_components/bright_side/frontend/page-arrange.js';
import { PanelsTab } from '../custom_components/bright_side/frontend/page-panels.js';
import { cellsOf } from '../custom_components/bright_side/frontend/values.js';
import { GABLE, STRINGS } from './card_plants.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 5, 15, 12);
const PLANT = { ...GABLE, entry_id: 'plant', arrangement: {} };

let window;
const changed = () => window.dispatchEvent(new Event(PLANT_CHANGED));
const settle = () => vi.advanceTimersByTimeAsync(0);

/** Home Assistant; `layout` may be a promise somebody settles later. */
function house(layout = () => PLANT) {
  const asked = [];
  const callWS = vi.fn(async ({ type, statistic_ids: ids, start_time: from }) => {
    asked.push(type);
    // Every sensor has a value, as on a day that is there.
    if (ids) return Object.fromEntries(ids.map((id) => [id, [{ start: Date.parse(from), mean: 1 }]]));
    return type === 'bright_side/layout' ? layout() : type === 'bright_side/page' ? { plants: [] } : {};
  });
  return { states: {}, config: { time_zone: 'UTC' }, callWS, count: (what) => asked.filter((type) => type === `bright_side/${what}`).length };
}

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  window = fakeDom(vi);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the card', () => {
  const put = (hass) => {
    const card = Object.assign(new BrightSideCard(), { _render: vi.fn(), isConnected: true });
    card.hass = hass;
    card.connectedCallback();
    return card;
  };
  const take = (card) => {
    card.isConnected = false;
    card.disconnectedCallback();
  };

  it('asks when it comes, every five minutes, and when the plant was changed', async () => {
    const hass = house();
    const card = put(hass);
    await settle();
    expect(hass.count('layout')).toBe(1);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(hass.count('layout')).toBe(2);
    changed();
    await settle();
    expect(hass.count('layout')).toBe(3);
    take(card);
  });

  it('is a clock', async () => {
    const card = put(house());
    await settle();
    card._render.mockClear();
    await vi.advanceTimersByTimeAsync(3.5 * MINUTE);
    expect(card._render).toHaveBeenCalledTimes(3);
    take(card);
  });

  it('leaves nothing behind, and comes back', async () => {
    const hass = house();
    const card = put(hass);
    await settle();
    const dialog = { closeDialog: vi.fn() };
    const size = { disconnect: vi.fn() };
    Object.assign(card, { _at: START, _dialog: dialog, _size: size });
    take(card);
    expect(dialog.closeDialog).toHaveBeenCalled();
    expect(size.disconnect).toHaveBeenCalled();
    expect(card._at).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    card._render.mockClear();
    changed();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(hass.count('layout')).toBe(1);
    expect(card._render).not.toHaveBeenCalled();

    card.isConnected = true;
    card.connectedCallback();
    changed();
    await settle();
    expect(hass.count('layout')).toBeGreaterThan(1);
    take(card);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asks once more when the plant was changed while an answer was on its way', async () => {
    const answers = [];
    const hass = house(() => new Promise((resolve) => answers.push(resolve)));
    const card = put(hass);
    changed();
    changed();
    expect(answers).toHaveLength(1);
    answers[0](PLANT);
    await settle();
    expect(answers).toHaveLength(2);
    answers[1]({ ...PLANT, arrangement: { rotate: 90 } });
    await settle();
    expect(answers).toHaveLength(2);
    expect(card._plant.arrangement).toEqual({ rotate: 90 });
    take(card);
  });

  it('looks for new files with every answer and every minute, but only while it is there', async () => {
    const card = Object.assign(new BrightSideCard(), { _render: vi.fn() });
    const look = vi.spyOn(card, '_freshen');
    card.isConnected = true;
    card.hass = house();
    await settle();
    expect(look).toHaveBeenCalledTimes(1);
    card.connectedCallback();
    await settle();
    look.mockClear();
    await vi.advanceTimersByTimeAsync(2.5 * MINUTE);
    expect(look).toHaveBeenCalledTimes(2);
    take(card);
    card.stale = 'untouched';
    card._freshen();
    expect(card.stale).toBe('untouched');
  });
});

describe('the editor', () => {
  it('follows the plant while it is open, but not out of a hand', async () => {
    let plant = PLANT;
    const hass = house(() => plant);
    const editor = Object.assign(new BrightSideCardEditor(), { _render: vi.fn(), classList: { toggle: vi.fn() } });
    editor.hass = hass;
    editor.connectedCallback();
    await settle();
    plant = { ...PLANT, facades: [] };
    editor._drag = {};
    changed();
    await settle();
    expect(editor._plant.facades).not.toEqual([]);
    editor._drag = null;
    await vi.advanceTimersByTimeAsync(1000);
    expect(editor._plant.facades).toEqual([]);

    editor.disconnectedCallback();
    const before = hass.count('layout');
    changed();
    await settle();
    expect(hass.count('layout')).toBe(before);
  });
});

describe('the page', () => {
  const put = (hass) => {
    const page = Object.assign(new BrightSidePage(), { _hass: hass, picker: {}, update: vi.fn(), classList: { toggle: vi.fn() } });
    page.connectedCallback();
    return page;
  };

  it('asks when it comes, every five minutes, and when the plant was changed', async () => {
    const hass = house();
    const page = put(hass);
    await settle();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    changed();
    await settle();
    expect(hass.count('page')).toBe(3);

    page.disconnectedCallback();
    expect(vi.getTimerCount()).toBe(0);
    changed();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(hass.count('page')).toBe(3);
  });

  it('asks once more when the plant was changed while an answer was on its way', async () => {
    const answers = [];
    const hass = { callWS: vi.fn(({ type }) => (type.endsWith('/page') ? new Promise((resolve) => answers.push(resolve)) : {})) };
    const page = put(hass);
    changed();
    changed();
    expect(answers).toHaveLength(1);
    answers[0]({ plants: [], station: 'old' });
    await settle();
    expect(answers).toHaveLength(2);
    answers[1]({ plants: [], station: 'new' });
    await settle();
    expect(answers).toHaveLength(2);
    expect(page.info.station).toBe('new');
    page.disconnectedCallback();
  });
});

describe('the periods of Yield', () => {
  const DAY = 24 * 60 * MINUTE;
  const cells = cellsOf(GABLE);
  const words = (key, values) => (values?.value === undefined ? key : `${key} ${values.value}`);
  /** An answer of `bright_side/history` for `kwh` on every stored day. */
  const answer = ({ start, end }, kwh = 1) => {
    const days = [];
    for (let time = Date.parse(start); time <= Date.parse(end); time += DAY) {
      const day = new Date(time).toISOString().slice(0, 10);
      days.push({ day, measured: day < '2026-06-15' ? kwh * 1000 : null });
    }
    return { first: '2026-01-01', days, panels: [], statistics: { available: true, missing: [] } };
  };
  const pageWith = (callWS, more = {}) => ({
    words, number: (v) => String(v), round: 1, admin: true,
    hass: { callWS, config: { time_zone: 'UTC' }, locale: { language: 'en' } },
    insight: { plant: GABLE, cells, settled: true, day: { start: START - 12 * 60 * MINUTE, steps: 0, series: {} }, values: { kwh: new Map() } },
    review: { looks: [] },
    address: (...parts) => parts.filter(Boolean).join('/'),
    go: (path, textContent) => Object.assign(new FakeElement('a'), { textContent, attributes: { href: path } }),
    ...more,
  });

  it('show only the answer to the last question when somebody pages fast', async () => {
    const asked = [];
    const callWS = vi.fn((message) => new Promise((resolve) => asked.push({ message, resolve })));
    const tab = new PanelsTab(pageWith(callWS));
    tab.go('week', 0);
    expect(tab.instead.children[0].attributes['aria-label']).toBe('loading');
    expect(tab.course.hidden).toBe(true);
    tab.go('week', -1);
    tab.go('week', -2);
    expect(asked).toHaveLength(3);
    asked[2].resolve(answer(asked[2].message, 5));
    await settle();
    const shown = tab.value.textContent;
    expect(shown).toBe('35\u00a0kWh');
    asked[0].resolve(answer(asked[0].message, 90));
    asked[1].resolve(answer(asked[1].message, 90));
    await settle();
    expect(tab.value.textContent).toBe(shown);
    expect(tab.courseTitle.textContent).toMatch(/^yieldDays · Jun 1/);
  });

  it('do not take a late answer after going back to what is shown', async () => {
    const asked = [];
    const callWS = vi.fn((message) => new Promise((resolve) => asked.push({ message, resolve })));
    const tab = new PanelsTab(pageWith(callWS));
    tab.go('week', -1);
    asked[0].resolve(answer(asked[0].message, 2));
    await settle();
    tab.go('week', -2);
    tab.go('week', -1);
    asked[1].resolve(answer(asked[1].message, 90));
    await settle();
    expect([tab.value.textContent, asked.length]).toEqual(['14\u00a0kWh', 2]);
  });

  it('keep what was there after an error, under its own name, and try again', async () => {
    let broken = false;
    const callWS = vi.fn(async (message) => {
      if (broken) throw new Error('broken');
      return answer(message);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const page = pageWith(callWS);
    const tab = new PanelsTab(page);
    const asked = async (what) => {
      callWS.mockClear();
      what();
      await settle();
      return callWS.mock.calls.length;
    };
    expect(await asked(() => tab.go('week', -1))).toBe(1);
    const title = tab.courseTitle.textContent;
    broken = true;
    expect(await asked(() => tab.go('week', -2))).toBe(1);
    expect(tab.instead.said).toMatch(/noPeriod/);
    expect([tab.courseTitle.textContent, tab.course.hidden]).toEqual([title, false]);
    // Not asked with every state, only by the button and with everything else.
    expect(await asked(() => tab.update())).toBe(0);
    expect(await asked(() => tab.instead.press('again'))).toBe(1);
    expect(await asked(() => tab.update())).toBe(0);
    page.round++;
    expect(await asked(() => tab.update())).toBe(1);
    broken = false;
    expect(await asked(() => tab.instead.press('again'))).toBe(1);
    expect(tab.instead.said).toBe('');
    expect(tab.courseTitle.textContent).not.toBe(title);
    vi.restoreAllMocks();
  });

  it('ask once and then again only with everything else', async () => {
    const callWS = vi.fn(async (message) => answer(message.start ? message : { start: '2026-06-15', end: '2026-06-15' }));
    const page = pageWith(callWS);
    const tab = new PanelsTab(page);
    tab.update();
    tab.update();
    await settle();
    tab.update();
    expect(callWS).toHaveBeenCalledTimes(1);
    page.round++;
    tab.update();
    await settle();
    expect(callWS).toHaveBeenCalledTimes(2);
  });

  it('compare the last 30 days with the 30 before, and the last 12 months with the 12 before', async () => {
    const callWS = vi.fn(async (message) => answer(message));
    const tab = new PanelsTab(pageWith(callWS));
    tab.go('month', 0);
    await settle();
    expect(callWS.mock.calls.map(([m]) => [m.start, m.end])).toEqual([['2026-05-17', '2026-06-15'], ['2026-04-17', '2026-05-16']]);
    expect(tab.value.textContent).toBe('29\u00a0kWh');
    expect(tab.text.textContent).toBe('inAllSoFar · daysWithValues · before30 30\u00a0kWh');
    callWS.mockClear();
    tab.go('year', 0);
    await settle();
    expect(callWS.mock.calls.map(([m]) => [m.start, m.end])).toEqual([['2025-07-01', '2026-06-15'], ['2024-07-01', '2025-06-15']]);
    callWS.mockClear();
    tab.go('month', -1);
    await settle();
    expect(callWS).toHaveBeenCalledTimes(1);
  });

  /** An answer for a plant of which the days from `since` on are stored. */
  const since = (first) => async (message) => {
    const { days } = answer(message);
    return { first, days: days.map((d) => ({ day: d.day, measured: d.day >= first ? 1000 : null })), panels: [], statistics: { available: true, missing: [] } };
  };
  const text = async (tab, kind, offset) => {
    tab.go(kind, offset);
    await settle();
    return tab.text.textContent;
  };

  it.each([
    ['all of it', '2025-01-01', 'before12 365\u00a0kWh'],
    ['a part of it', '2027-02-27', 'before12Part 2\u00a0kWh'],
    ['none of it', '2027-03-01', 'before12None'],
  ])('say of the time before 29 February what is stored: %s', async (_, first, said) => {
    vi.setSystemTime(Date.UTC(2028, 1, 29, 12));
    const callWS = vi.fn(async (message) => {
      const { days } = answer(message);
      return { first, days: days.map((d) => ({ day: d.day, measured: d.day >= first ? 1000 : null })), panels: [], statistics: {} };
    });
    const tab = new PanelsTab(pageWith(callWS));
    const told = await text(tab, 'year', 0);
    // Up to the last day of February a year earlier.
    expect([callWS.mock.calls[1][0].start, callWS.mock.calls[1][0].end]).toEqual(['2026-03-01', '2027-02-28']);
    expect(told).toContain(said);
  });

  it('name the sum of the part that is stored of the time before', async () => {
    const tab = new PanelsTab(pageWith(vi.fn(since('2026-05-01'))));
    expect(await text(tab, 'month', 0)).toContain('before30Part 16\u00a0kWh');
  });

  it('have the last 35 days right after the update', async () => {
    // 35 days before today, as read after a start.
    const page = pageWith(vi.fn(since('2026-05-11')));
    // All 29 days that are over; today is still being read.
    page.insight.settled = false;
    const tab = new PanelsTab(page);
    expect(await text(tab, 'month', 0)).not.toContain('daysWithValues');
    expect(tab.value.textContent).toBe('29\u00a0kWh');
    await text(tab, 'month', -1);
    expect(tab.value.textContent).toBe('21\u00a0kWh');
    expect(tab.bar.children[1].children[0].attributes['aria-disabled']).toBe('true');
  });

  it('stop the arrow back where nothing is stored, and say to an administrator that more can be fetched', async () => {
    const callWS = vi.fn(async (message) => ({ ...answer(message.start ? message : { start: '2026-06-15', end: '2026-06-15' }), first: null }));
    for (const admin of [true, false]) {
      const tab = new PanelsTab(pageWith(callWS, { admin }));
      tab.update();
      await settle();
      expect(tab.bar.children[1].children[0].attributes['aria-disabled']).toBe('true');
      expect(tab.note.said).toBe(admin ? 'nothingYet olderDays olderLink' : '');
      // The way to where they are fetched, for who may fetch them.
      expect(tab.note.find('olderLink').map((a) => a.attributes.href)).toEqual(admin ? ['setup/history'] : []);
    }
  });

  it('are read again after a look elsewhere while older days are fetched', async () => {
    let running = true;
    const callWS = vi.fn(async (message) => ({ ...answer(message.start ? message : { start: '2026-06-15', end: '2026-06-15' }), fetch: { running } }));
    const tab = new PanelsTab(pageWith(callWS));
    for (const asked of [1, 2, 2]) {
      tab.update();
      await settle();
      expect(callWS).toHaveBeenCalledTimes(asked);
      running = false;
      // Nothing to do after the second answer, which came when the run was over.
      tab.leave();
    }
  });

  it('has the long list last, so that nobody has to scroll past it to the chart', async () => {
    const tab = new PanelsTab(pageWith(vi.fn(async (message) => answer(message.start ? message : { start: '2026-06-15', end: '2026-06-15' }))));
    for (const [kind, first] of [['week', 'course'], ['day', 'drawing'], ['month', 'course']]) {
      tab.go(kind, 0);
      await settle();
      const second = first === 'course' ? 'drawing' : 'course';
      expect(tab.content.children).toEqual([tab[first], tab[second], tab.table]);
    }
  });

  it('say which panels have no statistics', async () => {
    const callWS = vi.fn(async ({ type }) => (type === 'recorder/list_statistic_ids'
      ? cells.slice(1).map((c) => ({ statistic_id: c.power }))
      : { first: '2026-01-01', days: [], panels: [], statistics: { available: true, missing: ['x'] } }));
    const tab = new PanelsTab(pageWith(callWS));
    tab.update();
    await settle();
    expect(tab.silent).toEqual(['South roof 1.1']);
    expect(tab.note.said).toBe('noStatisticsOf');
  });
});

describe('an arrangement that is not saved', () => {
  const tabWith = (arrangement) => {
    vi.stubGlobal('CSS', { escape: String });
    vi.stubGlobal('document', { ...document, createElement: (name) => Object.assign(new FakeElement(name), { setConfig: vi.fn() }) });
    const page = {
      words: (key) => key, card: { arrange: vi.fn() }, insight: { plant: { ...PLANT, arrangement } },
      hass: { callWS: vi.fn(async ({ arrangement: sent }) => sent) },
    };
    const tab = new Arrange(page);
    return {
      page, tab,
      change: (config) => tab.editor.dispatchEvent(Object.assign(new Event('config-changed'), { detail: { config } })),
      becomes: (plant) => {
        page.insight = { plant: { ...page.insight.plant, ...plant } };
        tab.update();
      },
    };
  };

  it('loses what the plant has lost, and keeps the rest', async () => {
    const garage = { garage: { columns: 2 } };
    const { page, tab, change, becomes } = tabWith({ surfaces: garage });
    change({ surfaces: { ...garage, south_roof: { mirror: true } } });
    becomes({ surfaces: GABLE.surfaces.filter((s) => s.id !== 'garage'), arrangement: {} });
    expect(tab.draft).toEqual({ surfaces: { south_roof: { mirror: true } } });
    expect(tab.editor.setConfig).toHaveBeenLastCalledWith(tab.draft);
    // Nobody saved anything, so there is nothing to ask.
    expect(tab.note.said).toBe('unsaved');
    tab.save.click();
    await settle();
    expect(page.hass.callWS).toHaveBeenCalledWith(expect.objectContaining({ arrangement: { surfaces: { south_roof: { mirror: true } } } }));
  });

  it('says when another one was saved meanwhile, and asks before it replaces it', async () => {
    const { page, tab, change, becomes } = tabWith({});
    change({ rotate: 90 });
    expect(tab.note.said).toBe('unsaved');
    becomes({ arrangement: { rotate: 180 } });
    expect(tab.note.said).toMatch(/unsavedOther/);
    // Also after something else was changed, and on a page that was built anew.
    change({ rotate: 270 });
    expect(tab.note.said).toMatch(/unsavedOther/);
    expect(new Arrange(page).note.said).toMatch(/unsavedOther/);

    tab.save.click();
    FakeElement.asked.press('replaceNo');
    await settle();
    expect(page.hass.callWS).not.toHaveBeenCalled();
    tab.save.click();
    FakeElement.asked.press('replaceYes');
    await settle();
    expect(page.hass.callWS).toHaveBeenCalledTimes(1);
    expect([tab.note.children.at(-1).textContent, tab.stored]).toEqual(['saved', { rotate: 270 }]);

    // What comes back from one's own saving is not somebody else.
    change({ rotate: 90 });
    becomes({ arrangement: { rotate: 270 } });
    FakeElement.asked = null;
    tab.save.click();
    await settle();
    expect([FakeElement.asked, page.hass.callWS.mock.calls.length]).toEqual([null, 2]);
  });

  it('shows the other one after it was discarded', () => {
    const { tab, change, becomes } = tabWith({});
    change({ rotate: 90 });
    becomes({ arrangement: { rotate: 180 } });
    tab.discard.click();
    expect(tab.editor.setConfig).toHaveBeenLastCalledWith({ rotate: 180 });
    tab.undo.click();
    expect(tab.note.said).toMatch(/unsavedOther/);
    tab.discard.click();
  });

  it('keeps the window open until it is saved, discarded or changed back', async () => {
    const holders = globalThis[Symbol.for('bright-side-holders')];
    const held = () => [...holders].some((reason) => reason());
    const stored = { rotate: 90 };
    vi.stubGlobal('document', {
      ...document,
      createElement: (name) => Object.assign(new FakeElement(name), { setConfig: vi.fn() }),
    });
    const page = {
      words: (key) => key, go: () => new FakeElement('a'), card: { arrange: vi.fn() },
      hass: { callWS: vi.fn(async ({ arrangement }) => arrangement) }, insight: { plant: { entry_id: 'plant', arrangement: stored } },
    };
    const tab = new Arrange(page);
    const change = (config) => tab.editor.dispatchEvent(Object.assign(new Event('config-changed'), { detail: { config } }));
    expect([held(), tab.save.hidden]).toEqual([false, true]);

    change({ rotate: 180 });
    expect([held(), tab.save.hidden]).toEqual([true, false]);
    change({ rotate: 90 });
    expect([held(), tab.save.hidden]).toEqual([false, true]);

    change({ rotate: 180 });
    tab.discard.click();
    expect([held(), tab.save.hidden]).toEqual([false, true]);
    expect(tab.editor.setConfig).toHaveBeenLastCalledWith(stored);
    // That was at once, and can be taken back just as quickly.
    expect(tab.undo.hidden).toBe(false);
    tab.undo.click();
    expect([held(), tab.save.hidden, tab.undo.hidden]).toEqual([true, false, true]);
    expect(tab.editor.setConfig).toHaveBeenLastCalledWith({ rotate: 180 });

    change({ rotate: 180 });
    tab.save.click();
    await settle();
    expect([held(), tab.save.hidden]).toEqual([false, true]);
    expect(page.card.arrange).toHaveBeenCalledWith({ rotate: 180 });

    // Somebody else saved the very same thing meanwhile.
    change({ rotate: 270 });
    page.insight = { plant: { entry_id: 'plant', arrangement: { rotate: 270 } } };
    tab.update();
    expect([held(), tab.save.hidden]).toEqual([false, true]);
  });
});

describe('right after a start of Home Assistant', () => {
  const HOUR = 60 * MINUTE;
  const DAY = Date.UTC(2026, 5, 15);
  const power = (card) => card._cells.map((c) => c.power);

  /** `recorder` answers the statistics: (ids, from) -> rows, or a promise of them. */
  const put = (recorder, config = {}) => {
    const asked = [];
    const hass = {
      states: {}, config: { time_zone: 'UTC', ...config },
      callWS: vi.fn(async ({ type, statistic_ids: ids, start_time: from }) => {
        if (ids) {
          asked.push((Date.parse(from) - DAY) / HOUR);
          return recorder(ids);
        }
        return type === 'bright_side/layout' ? PLANT : {};
      }),
    };
    const card = Object.assign(new BrightSideCard(), { _render: vi.fn(), isConnected: true });
    card.hass = hass;
    card.connectedCallback();
    return { card, asked };
  };
  const all = (ids) => Object.fromEntries(ids.map((id) => [id, [{ start: at(), mean: 5 }]]));
  const take = (card) => {
    card.isConnected = false;
    card.disconnectedCallback();
    expect(vi.getTimerCount()).toBe(0);
  };
  // The day is kept for all cards of a window, so each case has its own.
  let later = 0;
  beforeEach(() => vi.setSystemTime(DAY + ++later * 24 * HOUR + 12 * HOUR));
  const at = () => DAY + later * 24 * HOUR;

  it('does not believe an empty answer, and reads the whole day again soon', async () => {
    let ready = false;
    const { card, asked } = put((ids) => (ready ? all(ids) : {}));
    await settle();
    expect([card._settled, asked.length]).toEqual([undefined, 1]);
    ready = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(card._settled).toBe(true);
    expect(card._day.series[power(card)[0]][0]).toBe(5);
    // Both times from midnight.
    expect(asked.map((hours) => hours % 24)).toEqual([0, 0]);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(asked).toHaveLength(2);
    take(card);
  });

  it('says what is missing when no answer comes, and asks again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let answer = () => new Promise(() => {});
    const { card, asked } = put((ids) => answer(ids));
    await vi.advanceTimersByTimeAsync(14_000);
    expect(card._settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    expect([card._settled, card._day]).toEqual([true, undefined]);
    answer = all;
    // The open question is given up after a minute.
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(asked.length).toBeGreaterThan(1);
    expect(card._day.series[power(card)[0]][0]).toBe(5);
    take(card);
    vi.restoreAllMocks();
  });

  const PLACE = { latitude: 51.5, longitude: 0 };
  const night = () => vi.setSystemTime(at() + 3 * HOUR);

  it('takes an empty answer before sunrise for what it is', async () => {
    night();
    const { card, asked } = put(() => ({}), PLACE);
    await settle();
    expect(card._settled).toBe(true);
    await vi.advanceTimersByTimeAsync(4 * MINUTE);
    expect(asked).toHaveLength(1);
    take(card);
  });

  it('asks again after an error also at night', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    night();
    const { card, asked } = put(() => Promise.reject(new Error('starting')), PLACE);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(asked.length).toBeGreaterThan(1);
    take(card);
    vi.restoreAllMocks();
  });

  it('asks again about an empty answer at noon', async () => {
    const { card, asked } = put(() => ({}), PLACE);
    await settle();
    expect(card._settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(asked.length).toBeGreaterThan(1);
    take(card);
  });

  it('says what is missing also after it was moved while reading', async () => {
    const { card } = put(() => new Promise(() => {}));
    await settle();
    card.disconnectedCallback();
    card.connectedCallback();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(card._settled).toBe(true);
    card.isConnected = false;
    card.disconnectedCallback();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps on asking after errors, at least every minute', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { card, asked } = put(() => Promise.reject(new Error('starting')));
    await vi.advanceTimersByTimeAsync(4 * MINUTE);
    const before = asked.length;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(asked.length).toBeGreaterThan(before);
    take(card);
    vi.restoreAllMocks();
  });

  it('stops asking early about a single sensor without a value', async () => {
    const { card, asked } = put((ids) => all(ids.slice(1)));
    await settle();
    expect(card._settled).toBe(true);
    await vi.advanceTimersByTimeAsync(4 * MINUTE);
    const tries = asked.length;
    await vi.advanceTimersByTimeAsync(50_000);
    expect(asked).toHaveLength(tries);
    take(card);
  });

  it('reads the whole day again after the connection was lost, and loses nothing', async () => {
    let rows = all;
    const { card, asked } = put((ids) => rows(ids));
    await settle();
    rows = () => ({});
    changed();
    await settle();
    expect(asked.map((hours) => hours % 24)).toEqual([0, 0]);
    expect(card._day.series[power(card)[0]][0]).toBe(5);
    take(card);
  });
});
