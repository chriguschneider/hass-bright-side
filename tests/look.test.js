// What card, editor and page share: buttons, questions, groups of choices, the
// chart, the tabs, and the areas of the setup.
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSideCard } from '../custom_components/bright_side/frontend/bright-side-card.js';
import { BrightSideCardEditor } from '../custom_components/bright_side/frontend/bright-side-card-editor.js';
import { BrightSidePage } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { Chart } from '../custom_components/bright_side/frontend/chart.js';
import { isSet, withoutSettings } from '../custom_components/bright_side/frontend/config.js';
import { button, keep, neighbour } from '../custom_components/bright_side/frontend/look.js';
import { choice, toggle } from '../custom_components/bright_side/frontend/page-parts.js';
import { ForecastTab } from '../custom_components/bright_side/frontend/page-forecast.js';
import { PanelsTab } from '../custom_components/bright_side/frontend/page-panels.js';
import { AREAS, SetupTab } from '../custom_components/bright_side/frontend/page-setup.js';
import { ShadeTab } from '../custom_components/bright_side/frontend/page-shade.js';
import { SolarTab } from '../custom_components/bright_side/frontend/page-solar.js';
import { PAGE_LANGUAGES, pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { TodayTab } from '../custom_components/bright_side/frontend/page-today.js';
import { BrightSideDialog } from '../custom_components/bright_side/frontend/popup.js';
import { LANGUAGES, textFor } from '../custom_components/bright_side/frontend/text.js';
import { GABLE } from './card_plants.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const settle = () => new Promise((resolve) => setTimeout(resolve));
/** Press a key on an element inside of `root`. */
const press = (root, name, target) => {
  const event = new Event('keydown', { cancelable: true });
  Object.defineProperty(event, 'key', { value: name });
  Object.defineProperty(event, 'target', { value: target });
  root.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  fakeDom(vi);
  vi.stubGlobal('CSS', { escape: String });
});
afterEach(() => vi.unstubAllGlobals());

describe('a button', () => {
  it('turns while it works, and cannot be pressed twice', async () => {
    let done;
    const run = vi.fn(() => new Promise((resolve) => (done = resolve)));
    const save = button({ text: 'Save', busy: 'Saving', run });
    save.click();
    save.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect([save.said, save.attributes['aria-disabled']]).toEqual(['Saving', 'true']);
    done();
    await settle();
    expect([save.said, save.attributes['aria-disabled'], save.children.length]).toEqual(['Save', 'false', 1]);
  });

  it('asks before what cannot be undone, and pressing it twice is no answer', async () => {
    const run = vi.fn();
    const sure = { question: 'Remove it?', text: 'It is gone.', no: 'Keep it', yes: 'Remove' };
    const remove = button({ text: 'Remove …', sure, run });
    remove.click();
    expect(FakeElement.asked.said).toBe('Remove it? It is gone. Keep it Remove');
    // The harmless answer has the focus.
    expect(FakeElement.focused.said).toBe('Keep it');
    FakeElement.asked.press('Keep it');
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(FakeElement.focused).toBe(remove);

    remove.click();
    FakeElement.asked.press('Remove');
    await settle();
    expect(run).toHaveBeenCalledTimes(1);

    // Escape is a no.
    remove.click();
    FakeElement.asked.close();
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('a question', () => {
  const sure = { question: 'Delete it?', text: 'It is gone.', no: 'No', yes: 'Yes' };
  const model = (buttons = []) => ({ title: 'Panel', chart: null, rows: [], note: '', mark: null, buttons });
  const popup = (params) => {
    const element = Object.assign(new BrightSideDialog(), { shadowRoot: new FakeElement('root'), isConnected: true, dispatchEvent: vi.fn() });
    element.showDialog({ words: textFor('en'), opened: vi.fn(), closed: vi.fn(), model: model(), ...params });
    return element;
  };

  it('goes with its pop-up, as a no', async () => {
    const run = vi.fn();
    const element = popup({ model: model([{ name: 'forget', text: 'Forget', sure, run }]) });
    element._parts.buttons.press('Forget');
    const { asked } = FakeElement;
    element.closeDialog();
    asked.press('Yes');
    await settle();
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ['another tab', (page) => page.start()],
    ['another page', (page) => page.disconnectedCallback()],
  ])('goes with its tab, as a no: %s', async (_, go) => {
    const page = Object.assign(new BrightSidePage(), {
      _hass: { user: { is_admin: true } }, _route: { path: '/today' }, tab: 'solar', plantId: null, card: {}, size: { disconnect: vi.fn() },
      showTabs: vi.fn(), update: vi.fn(), scrollIntoView: vi.fn(),
    });
    const run = vi.fn();
    button({ text: 'Forget', sure, run }).click();
    const { asked } = FakeElement;
    go(page);
    asked.press('Yes');
    await settle();
    expect(run).not.toHaveBeenCalled();
  });

  it('goes with the editor, as a no', async () => {
    const run = vi.fn();
    button({ text: 'Remove', sure, run }).click();
    const { asked } = FakeElement;
    new BrightSideCardEditor().disconnectedCallback();
    asked.press('Yes');
    await settle();
    expect(run).not.toHaveBeenCalled();
  });

  it('is asked only when there is something to ask', async () => {
    const run = vi.fn();
    let ask = null;
    const save = button({ text: 'Save', sure: () => ask, run });
    save.click();
    await settle();
    expect([run.mock.calls.length, FakeElement.asked]).toEqual([1, null]);
    ask = sure;
    save.click();
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    FakeElement.asked.press('Yes');
    await settle();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('and a pop-up give the focus to the row that took the place of the one they came from', () => {
    const row = new FakeElement('button');
    row.dataset.focus = 'panel';
    const now = new FakeElement('button');
    const root = Object.assign(new FakeElement('root'), { querySelector: (what) => (what === '[data-focus="panel"]' ? now : null) });
    row.getRootNode = () => (row.isConnected ? root : row);
    const element = popup({ opener: row });
    row.isConnected = false;
    element.closeDialog();
    expect(FakeElement.focused).toBe(now);
  });
});

describe('a key with Alt, Ctrl or Meta', () => {
  it.each(['altKey', 'ctrlKey', 'metaKey'])('belongs to browser and system: %s', (held) => {
    const event = (root, target) => {
      const key = Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowLeft', [held]: true });
      Object.defineProperty(key, 'target', { value: target });
      root.dispatchEvent(key);
      return key.defaultPrevented;
    };
    const run = vi.fn();
    const group = choice({ label: 'Period', options: [['today', 'Today'], ['week', '7 days']], run });
    const chart = new Chart();
    chart.update({ slots: [{ name: '8:00', measured: 1 }], top: 1, unit: 'W', ticks: [], write: String, label: '', names: {} });
    expect([event(group.root, group.root.children[0]), event(chart.plot, chart.plot), run.mock.calls.length, chart.at]).toEqual([false, false, 0, null]);

    const page = Object.assign(new BrightSidePage(), { nav: new FakeElement('div'), navigate: vi.fn() });
    const links = [new FakeElement('a'), new FakeElement('a')];
    page.nav.append(...links);
    for (const link of links) link.closest = () => link;
    const preventDefault = vi.fn();
    page.key({ key: 'ArrowLeft', [held]: true, target: links[1], preventDefault });
    const card = Object.assign(new BrightSideCard(), { _range: { from: 0, home: 1e7, to: 2e7 }, _track: [{ x: 0 }, { x: 1 }], _sun: { up: true }, _show: vi.fn() });
    card._key({ key: 'ArrowLeft', [held]: true, preventDefault, stopPropagation: vi.fn() });
    const editor = Object.assign(new BrightSideCardEditor(), { _itemAt: () => ({ kind: 'surface' }), _chosen: { kind: 'surface' }, _find: () => ({}), _shift: vi.fn() });
    editor._key({ key: 'ArrowLeft', [held]: true, preventDefault });
    expect([page.navigate, card._show, editor._shift, preventDefault].map((f) => f.mock.calls.length)).toEqual([0, 0, 0, 0]);
  });
});

describe('what came of a button on the first tab', () => {
  const tabWith = () => {
    vi.useFakeTimers({ now: 0 });
    const cell = { key: 'a', label: '1.1', surface: { name: 'Roof' } };
    const page = { words: textFor('en'), update: vi.fn(), card: { correct: async () => ({ ok: true, text: 'Stored.' }) } };
    const tab = new TodayTab(page);
    for (const name of ['fillVerdict', 'fillLooks', 'fillDay']) tab[name] = vi.fn();
    Object.assign(page, { insight: { values: {}, cells: [] }, review: { looks: [] } });
    return { tab, cell };
  };
  afterEach(() => vi.useRealTimers());

  it('is gone after a few minutes', async () => {
    const { tab, cell } = tabWith();
    await tab.accept(cell);
    vi.setSystemTime(60_000);
    tab.update();
    expect(tab.note.said).toMatch(/Roof 1.1: Stored/);
    vi.setSystemTime(4 * 60_000);
    tab.update();
    expect(tab.note.said).toBe('');
  });

  it('is gone with the tab', async () => {
    const { tab, cell } = tabWith();
    await tab.accept(cell);
    const page = Object.assign(new BrightSidePage(), {
      _hass: { user: {} }, _route: { path: '/solar' }, tab: 'today', plantId: null, card: {}, showTabs: vi.fn(), update: vi.fn(), scrollIntoView: vi.fn(),
    });
    page.tabs.set('today', tab);
    page.start();
    expect(tab.note.said).toBe('');
  });
});

describe('one of a few', () => {
  it('is gone through with the arrow keys, Home and End, and round', () => {
    const items = ['a', 'b', 'c'];
    expect([neighbour('ArrowRight', items, 'c'), neighbour('ArrowLeft', items, 'a'), neighbour('Home', items, 'b'), neighbour('End', items, 'b')])
      .toEqual(['a', 'c', 'a', 'c']);
    expect(neighbour('Enter', items, 'b')).toBeUndefined();
  });

  it('has one stop for Tab', () => {
    const run = vi.fn();
    const group = choice({ label: 'Period', options: [['today', 'Today'], ['week', '7 days']], run });
    group.show('today');
    const [today, week] = group.root.children;
    expect([today.tabIndex, week.tabIndex, today.attributes['aria-checked']]).toEqual([0, -1, 'true']);
    expect(press(group.root, 'ArrowRight', today).defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledWith('week');
    expect(FakeElement.focused).toBe(week);
  });
});

describe('a switch', () => {
  const sure = { question: 'Off?', text: 'Then it is off.', no: 'No', yes: 'Yes' };

  it('works at once, and goes back with a reason when it fails', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue();
    const root = toggle({ title: 'Sidebar', on: false, sure, run, failed: (e) => `Not saved: ${e.message}` });
    const knob = root.children[0].children[1];
    knob.click();
    expect(knob.attributes['aria-checked']).toBe('true');
    await settle();
    expect(knob.attributes['aria-checked']).toBe('false');
    expect(root.said).toMatch(/Not saved: no/);
    knob.click();
    await settle();
    expect([knob.attributes['aria-checked'], root.said]).toEqual(['true', 'Sidebar']);

    knob.click();
    FakeElement.asked.press('No');
    await settle();
    expect(run).toHaveBeenCalledTimes(2);
    knob.click();
    FakeElement.asked.press('Yes');
    await settle();
    expect(run).toHaveBeenLastCalledWith(false);
  });
});

describe('a box', () => {
  it('is filled anew only when it says something else', () => {
    const host = new FakeElement('div');
    const build = vi.fn(() => [new FakeElement('p'), null]);
    keep(host, [1], build);
    keep(host, [1], build);
    expect(build).toHaveBeenCalledTimes(1);
    expect(host.children).toHaveLength(1);
  });
});

describe('the chart', () => {
  const slot = (name, values) => ({ name, measured: null, expected: null, compared: null, unknown: false, note: null, ...values });

  it('explains only what is in it, and says what a slot holds', () => {
    const chart = new Chart();
    chart.update({
      slots: [slot('8:00', { measured: 100, compared: 120 }), slot('8:15', { unknown: true }), slot('8:30', { expected: 90 })],
      top: 120, unit: 'W', now: 1.5, ticks: [], write: String, label: 'The day',
      names: { measured: 'Measured', expected: 'Expected', compared: 'Forecast', unknown: 'No data' },
    });
    expect(Object.entries(chart.keys).filter(([, k]) => !k.root.hidden).map(([name]) => name)).toEqual(['measured', 'expected', 'compared', 'unknown']);
    const classes = chart.plot.children.map((c) => c.className);
    expect(classes.filter((c) => ['nobody', 'now'].includes(c))).toEqual(['nobody', 'now']);
    const said = () => chart.plot.attributes['aria-valuetext'];
    expect(said()).toBe('The day');
    press(chart.plot, 'ArrowRight', chart.plot);
    expect(said()).toBe('8:00, Measured 100\u00a0W, Forecast 120\u00a0W');
    press(chart.plot, 'ArrowRight', chart.plot);
    expect(said()).toBe('8:15: No data');
    press(chart.plot, 'End', chart.plot);
    expect(said()).toBe('8:30, Expected 90\u00a0W');
  });
});

describe('the tabs', () => {
  const pageWith = (extra = {}) => {
    const page = Object.assign(new BrightSidePage(), {
      _hass: { user: { is_admin: true } }, words: pageTextFor('en'), nav: new FakeElement('div'), main: new FakeElement('main'), tab: 'today', ...extra,
    });
    page.navigate = vi.fn();
    page.showTabs();
    return page;
  };

  it('are a list of links of which one is chosen', () => {
    const { nav } = pageWith();
    expect(nav.children.map((t) => [t.href, t.attributes.role, t.attributes['aria-selected'], t.tabIndex])).toEqual([
      ['/bright-side/today', 'tab', 'true', 0], ['/bright-side/solar', 'tab', 'false', -1], ['/bright-side/setup', 'tab', 'false', -1],
    ]);
    expect(pageWith({ _hass: { user: {} } }).nav.children).toHaveLength(2);
  });

  it('count what needs somebody, on the first one', () => {
    const [today, solar] = pageWith({ count: 2 }).nav.children;
    expect(today.attributes['aria-label']).toBe('Today, needs you: 2');
    expect(today.children.at(-1)).toMatchObject({ className: 'count', textContent: 2 });
    expect(solar.attributes['aria-label']).toBeUndefined();
    expect(pageWith().nav.children[0].attributes['aria-label']).toBeUndefined();
  });

  it('open with the arrow keys, Home and End, each under its address', () => {
    const page = pageWith();
    const links = page.nav.children;
    for (const link of links) {
      link.closest = () => link;
      link.setAttribute('href', link.href);
    }
    for (const [name, from, to] of [['ArrowRight', 0, 'solar'], ['ArrowLeft', 0, 'setup'], ['End', 1, 'setup'], ['Home', 2, 'today']]) {
      page.key({ key: name, target: links[from], preventDefault: vi.fn() });
      expect(page.navigate).toHaveBeenLastCalledWith(`/bright-side/${to}`);
    }
  });

  it('keep the plant and the area in the address', () => {
    const page = pageWith({ plantId: 'a b' });
    expect(page.address('setup', page.plantId, 'arrange')).toBe('/bright-side/setup/arrange/a%20b');
    expect(page.address('solar')).toBe('/bright-side/solar/a%20b');
    expect(page.address('solar', page.plantId, 'shade')).toBe('/bright-side/solar/shade/a%20b');
  });
});

describe('the views of Solar', () => {
  afterEach(() => vi.restoreAllMocks());
  const solar = (area = null) => {
    for (const View of [PanelsTab, ForecastTab, ShadeTab]) vi.spyOn(View.prototype, 'update').mockImplementation(() => {});
    const page = {
      words: pageTextFor('en'), area, plantId: 'abc', navigate: vi.fn(), go: () => new FakeElement('a'),
      address: (...parts) => BrightSidePage.prototype.address.call({}, ...parts),
    };
    const tab = new SolarTab(page);
    tab.update();
    return { page, tab, items: tab.choice.root.children };
  };
  const chosen = (items) => items.map((item) => item.attributes['aria-checked']);

  it('each open by their address, and only the open one is drawn', () => {
    for (const [area, View, at] of [[null, PanelsTab, 0], ['shade', ShadeTab, 1], ['forecast', ForecastTab, 2]]) {
      const { tab, items } = solar(area);
      expect(tab.open).toBeInstanceOf(View);
      expect(tab.inside.children).toEqual([tab.open.root]);
      expect(chosen(items)).toEqual([0, 1, 2].map((i) => String(i === at)));
      vi.restoreAllMocks();
    }
  });

  it('are chosen by the choice and the arrow keys, each under its address', () => {
    const { page, tab, items } = solar();
    expect(items.map((item) => item.textContent)).toEqual(['Yield', 'Shade', 'Forecast']);
    items[2].click();
    expect(page.navigate).toHaveBeenLastCalledWith('/bright-side/solar/forecast/abc');
    items[0].click();
    expect(page.navigate).toHaveBeenLastCalledWith('/bright-side/solar/abc');
    press(tab.choice.root, 'ArrowRight', items[0]);
    expect(page.navigate).toHaveBeenLastCalledWith('/bright-side/solar/shade/abc');
    press(tab.choice.root, 'ArrowLeft', items[0]);
    expect(page.navigate).toHaveBeenLastCalledWith('/bright-side/solar/forecast/abc');
  });

  it('keep what they were doing, and hear of leaving and pointing', () => {
    const { page, tab } = solar();
    const first = tab.open;
    first.leave = vi.fn();
    first.point = vi.fn();
    tab.point('spot');
    page.area = 'shade';
    tab.update();
    expect([first.point.mock.calls, first.leave.mock.calls.length]).toEqual([[['spot']], 1]);
    tab.point('spot');
    page.area = null;
    tab.update();
    expect(tab.open).toBe(first);
    tab.leave();
    expect(first.leave).toHaveBeenCalledTimes(2);
  });
});

describe('the setup', () => {
  const setup = (arrangement = {}) => {
    vi.stubGlobal('document', {
      ...document, createElement: (name) => Object.assign(new FakeElement(name), { setConfig: vi.fn() }),
    });
    const page = {
      words: pageTextFor('en'), admin: true, area: null, plantId: null, number: String,
      go: (href, textContent, focus) => Object.assign(new FakeElement('a'), { href, textContent, focusName: focus }),
      address: (tab, plantId, area) => `/${[tab, area].filter(Boolean).join('/')}`, navigate: vi.fn(), card: { arrange: vi.fn() }, review: { reports: 0, mute: false },
      update: vi.fn(), hass: { states: {} }, info: { forecast: { source: 'open_meteo' }, station: null },
      insight: { plant: { ...GABLE, entry_id: 'setup', arrangement }, cells: [], values: { up: true } },
    };
    Object.defineProperty(page, 'plant', { get: () => page.insight.plant });
    const tab = new SetupTab(page);
    tab.update();
    return { page, tab };
  };

  it('lists its areas, and each says what is set', () => {
    const { tab } = setup();
    expect(tab.list.children.map((row) => row.href)).toEqual(Object.keys(AREAS).map((area) => `/setup/${area}`));
    const said = tab.list.children.map((row) => row.said);
    expect(said[0]).toMatch(/^Arrange the house Placed automatically/);
    expect(said[1]).toMatch(/^Surfaces and sensors \d surfaces, \d+ panels/);
    expect(said[2]).toMatch(/^Weather forecast Open-Meteo/);
    expect(said[3]).toMatch(/^Check against a station not chosen/);
  });

  it('keeps an arrangement that is not saved on the way through the other areas', () => {
    const { page, tab } = setup();
    page.area = 'arrange';
    tab.update();
    const { arrange } = tab;
    arrange.editor.dispatchEvent(Object.assign(new Event('config-changed'), { detail: { config: { rotate: 90 } } }));
    page.area = null;
    tab.update();
    expect(tab.list.children[0].said).toMatch(/Not saved yet/);
    for (const area of ['weather', 'arrange']) {
      page.area = area;
      tab.update();
    }
    expect(tab.arrange).toBe(arrange);
    expect(tab.inside).toBe(arrange.root);
    expect(arrange.draft).toEqual({ rotate: 90 });
    // Home Assistant builds the page anew: the work is still there.
    const again = setup();
    again.page.area = 'arrange';
    again.tab.update();
    expect(again.tab.arrange.editor.setConfig).toHaveBeenCalledWith({ rotate: 90 });
    again.tab.arrange.drop();
  });

  it('opens an area with its title, and leads back', () => {
    const { page, tab } = setup();
    page.area = 'surfaces';
    tab.update();
    expect(FakeElement.focused.textContent).toBe('Surfaces and sensors');
    tab.root.press('Setup');
    expect(page.navigate).toHaveBeenCalledWith('/setup');
  });
});

describe('the editor of a card', () => {
  const editorWith = (config, arrangeOnly = false) => {
    const editor = new BrightSideCardEditor();
    const root = new FakeElement('root');
    Object.assign(editor, { arrangeOnly, _words: textFor('en'), _hass: {}, _plant: { arrangement: {} }, _config: config, dispatchEvent: vi.fn() });
    editor._build(root);
    return { editor, root };
  };

  it('has its areas in the order of its family, the first one open', () => {
    const { root } = editorWith({});
    const parts = root.children.filter((c) => c.className === 'part');
    expect(parts.map((p) => p.find('What it shows').length + p.find('How it looks').length * 2 + p.find('What is on it').length * 3)).toEqual([1, 2, 3]);
    expect(parts.map((p) => p.children[0].attributes['aria-expanded'])).toEqual(['true', 'false', 'false']);
    parts[1].children[0].click();
    expect([parts[1].children[0].attributes['aria-expanded'], parts[1].children[1].hidden]).toEqual(['true', false]);
    expect(editorWith({}, true).root.children.filter((c) => c.className === 'part')).toEqual([]);
  });

  it('says what is set in an area that is closed', () => {
    const { editor } = editorWith({ rotate: 90 });
    const all = { title: 'Roof', look: 'bubble', numbers: true, facades: true };
    expect(editor._saysOf('What', all)).toBe('An arrangement of its own');
    expect(editor._saysOf('Look', all)).toBe('Bubble (round and filled), title “Roof”');
    expect(editor._saysOf('Content', { ...all, numbers: false })).toBe('Facades');
    expect(editor._saysOf('Content', { numbers: false, facades: false })).toBe('Nothing extra');
  });

  it('asks before it sets everything back, and keeps what is not its own', async () => {
    const config = { type: 'custom:bright-side-card', title: 'Roof', rotate: 90, grid_options: { columns: 12 } };
    const { editor } = editorWith(config);
    editor._render = vi.fn();
    editor._reset.click();
    expect(editor._config).toBe(config);
    FakeElement.asked.press('Reset card');
    await settle();
    expect(editor._config).toEqual({ type: 'custom:bright-side-card', grid_options: { columns: 12 } });
    expect([isSet(config), isSet(withoutSettings(config))]).toEqual([true, false]);
  });
});

describe('the texts', () => {
  it('are all there', () => {
    const folder = new URL('../custom_components/bright_side/frontend/', import.meta.url);
    const texts = { ...LANGUAGES.en, ...PAGE_LANGUAGES.en };
    for (const name of readdirSync(folder)) {
      for (const [, text] of readFileSync(new URL(name, folder), 'utf8').matchAll(/words\('(\w+)'/g)) expect(texts, name).toHaveProperty(text);
    }
  });
});
