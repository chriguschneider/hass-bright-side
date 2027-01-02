// The setup step by step: which steps are done, left out or open, where somebody
// goes on, and that each step holds the area of the overview.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSidePage, placeOf } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { SetupTab } from '../custom_components/bright_side/frontend/page-setup.js';
import { bar, firstOpen, leaveOut, leftOut, stateOfSteps, STEPS } from '../custom_components/bright_side/frontend/page-steps.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const words = pageTextFor('en');
const settle = () => vi.advanceTimersByTimeAsync(0);
let stored;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 5, 15, 12) });
  fakeDom(vi);
  vi.stubGlobal('CSS', { escape: String });
  stored = new Map();
  vi.stubGlobal('localStorage', { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const all = (root, is) => [root, ...(root.children ?? []).flatMap((c) => (c.children ? all(c, is) : []))].filter(is);
const roof = { id: 'south', name: 'South roof', azimuth: 190, tilt: 35, peak_power: 800, power: null, panels: [{ label: '1', power: 'sensor.a' }] };
const whole = { ...roof, id: 'north', name: 'North roof', panels: [], power: 'sensor.north' };
const wall = { id: 'wall', name: 'West wall', azimuth: 280, tilt: 90 };

const NOTHING = { set: { house: null, grid: false }, missing: [], late: [], statistics: { available: true, missing: [] }, now: {} };

const known = ({ surfaces = [], facades = [], arrangement = {}, info = { forecast: null }, fetched = false, energy = NOTHING } = {}) => ({
  plant: { entry_id: 'plant', surfaces, facades, arrangement }, info, energy, words, names: String,
  history: { fetched, since: '' }, count: (count, key) => `${count} ${key}`,
});

describe('the state of the steps', () => {
  it('is read from the plant', () => {
    expect(Object.values(stateOfSteps(known()))).toEqual(Array(7).fill('open'));
    const full = known({ surfaces: [roof], facades: [wall], arrangement: { rotate: 90 }, info: { forecast: { source: 'open_meteo' } }, fetched: true, energy: { set: { house: 'sensor' } } });
    expect(Object.values(stateOfSteps(full))).toEqual(Array(7).fill('done'));
  });

  it('leaves the panels open while a roof has one sensor for all of them', () => {
    expect(stateOfSteps(known({ surfaces: [roof, whole] }))).toMatchObject({ roofs: 'done', panels: 'open' });
  });

  it('remembers what was left out, until it is done', () => {
    leaveOut('plant', 'facades', true);
    expect(stateOfSteps(known()).facades).toBe('left');
    expect(stateOfSteps(known({ facades: [wall] })).facades).toBe('done');
    // Caught up with, also in another window: taken out again later it is open.
    expect(leftOut('plant').has('facades')).toBe(false);
    expect(stateOfSteps(known()).facades).toBe('open');
  });

  it('goes on at the first open one, and ends at the summary', () => {
    leaveOut('plant', 'panels', true);
    expect(firstOpen(stateOfSteps(known({ surfaces: [whole] })))).toBe('house');
    for (const name of Object.keys(STEPS)) leaveOut('plant', name, true);
    expect(firstOpen(stateOfSteps(known()))).toBe('done');
  });

  it('works where the browser stores nothing', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } });
    leaveOut('other', 'weather', true);
    expect(leftOut('other').has('weather')).toBe(true);
  });

  it('is said in the bar in words too, and the open one is marked', () => {
    const page = { words, plantId: null, address: (...parts) => `/${parts.filter(Boolean).join('/')}`, go: (href) => Object.assign(new FakeElement('a'), { href }) };
    const states = { roofs: 'done', panels: 'left', house: 'open', facades: 'open', weather: 'open', history: 'open', energy: 'open' };
    const items = bar(page, 'house', states, new Set()).children;
    expect(items.map((item) => item.className)).toEqual(['done', 'left-out', '', '', '', '', '']);
    expect(items.map((item) => item.attributes['aria-current'])).toEqual([undefined, undefined, 'step', undefined, undefined, undefined, undefined]);
    // Only what was open or is set can be gone to.
    expect(items.map((item) => item.children[0].localName)).toEqual(['a', 'a', 'span', 'span', 'span', 'span', 'span']);
    expect(items[1].children[0].children.at(-1).textContent).toBe(', left out');
  });
});

describe('the address of a step', () => {
  it('names the step, what is open in it, and the plant', () => {
    expect(placeOf('/setup/start', true)).toEqual({ tab: 'setup', area: 'start', plantId: null });
    expect(placeOf('/setup/start/abc', true)).toEqual({ tab: 'setup', area: 'start', plantId: 'abc' });
    expect(placeOf('/setup/start/house/abc', true)).toEqual({ tab: 'setup', area: 'start', step: 'house', plantId: 'abc' });
    expect(placeOf('/setup/start/roofs/roof/new', true)).toEqual({ tab: 'setup', area: 'start', step: 'roofs', thing: 'roof/new', plantId: null });
    expect(placeOf('/setup/start/facades/facade/wall/abc', true)).toMatchObject({ step: 'facades', thing: 'facade/wall', plantId: 'abc' });
    expect(placeOf('/setup/start/done', true)).toMatchObject({ step: 'done' });
    // For administrators only.
    expect(placeOf('/setup/start/roofs', false)).toEqual({ tab: 'today', area: null, plantId: null });
  });
});

/** The tab with a page around it that follows its own addresses. */
function setup({ surfaces = [roof], facades = [], info = { forecast: null, no_humour: false }, path = '/setup/start', first = null } = {}) {
  vi.stubGlobal('document', { ...document, createElement: (name) => Object.assign(new FakeElement(name), { setConfig: vi.fn() }) });
  const made = {};
  const page = (made.page = {
    words, admin: true, plantId: null, number: String, info, energy: NOTHING, round: 1,
    go: (href, textContent, focus, className) => Object.assign(new FakeElement('a'), { href, textContent, className, dataset: { focus } }),
    address: (tab, plantId, area, thing) => `/${[tab, area, thing].filter(Boolean).join('/')}`,
    follow: (to) => () => page.navigate(to),
    navigate: (to) => {
      made.path = to;
      Object.assign(page, { area: null, step: undefined, thing: undefined }, placeOf(to, true), { plantId: null });
      made.tab.update();
    },
    leaveFor: (to) => page.navigate(to),
    update: () => made.tab.update(),
    card: { arrange: vi.fn() }, review: { reports: 0, mute: false },
    hass: {
      states: {}, config: { time_zone: 'UTC' }, language: 'en',
      callWS: vi.fn(async () => ({ first, fetch: { running: false, finished: false } })),
      callApi: vi.fn(async (method) => (method === 'DELETE' ? undefined : { type: 'form', flow_id: 'f', data_schema: [] })),
    },
    insight: surfaces.length ? { plant: { entry_id: 'plant', surfaces, facades, arrangement: {} }, cells: [], values: { up: true } } : null,
  });
  const empty = { entry_id: 'plant', surfaces, facades, arrangement: {} };
  Object.defineProperty(page, 'plant', { get: () => page.insight?.plant ?? empty });
  Object.assign(page, { area: null }, placeOf(path, true), { plantId: null });
  made.tab = new SetupTab(page);
  made.tab.update();
  return made;
}

const links = (root) => all(root, (e) => e.localName === 'a');
const press = (h, text) => links(h.tab.root).find((a) => a.textContent === text).click();

describe('step by step', () => {
  it('comes back to the first open step, once it can be told which that is', async () => {
    const h = setup();
    expect(h.path).toBeUndefined();
    await settle();
    expect(h.path).toBe('/setup/start/house');
    expect(h.tab.count.textContent).toBe('Step 3 of 7');
  });

  it('begins a plant without a roof with the roofs, and needs one for the house', async () => {
    const h = setup({ surfaces: [] });
    await settle();
    expect(h.path).toBe('/setup/start/roofs');
    expect(h.tab.host.said).toContain('Add a roof');
    press(h, 'Next');
    press(h, 'Next');
    expect(h.path).toBe('/setup/start/house');
    expect(h.tab.host.said).toContain('There is no roof yet');
  });

  it('shows in a step only its part of the area, with addresses of its own', async () => {
    const h = setup({ facades: [wall], path: '/setup/start/roofs' });
    await settle();
    expect(h.tab.host.said).toContain('South roof');
    expect(h.tab.host.said).not.toContain('West wall');
    expect(links(h.tab.host).map((a) => a.href)).toContain('/setup/start/roofs/roof/south');
    press(h, 'Next');
    expect(h.tab.host.said).toContain('South roof');
    expect(h.tab.host.said).not.toContain('Add a roof');
  });

  it('leaves a step out, which Next does not, and focuses the title of the next', async () => {
    const h = setup({ path: '/setup/start/facades' });
    await settle();
    press(h, 'Leave out');
    expect(h.path).toBe('/setup/start/weather');
    expect(leftOut('plant').has('facades')).toBe(true);
    expect(FakeElement.focused.textContent).toBe('What will the weather be?');
    press(h, 'Next');
    expect(leftOut('plant').has('weather')).toBe(false);
  });

  it('offers nothing to leave out where a step is done', async () => {
    const h = setup({ path: '/setup/start/roofs' });
    await settle();
    expect(links(h.tab.buttons).map((a) => a.textContent)).toEqual(['Next']);
  });

  it('follows what was done in another window', async () => {
    const h = setup({ path: '/setup/start/weather' });
    await settle();
    expect(links(h.tab.buttons).map((a) => a.textContent)).toEqual(['Next', 'Back', 'Leave out']);
    h.page.info = { forecast: { source: 'open_meteo' } };
    h.tab.update();
    expect(links(h.tab.buttons).map((a) => a.textContent)).toEqual(['Next', 'Back']);
  });

  it('ends with what works, what takes days, and the way to Today', async () => {
    leaveOut('plant', 'facades', true);
    const h = setup({ path: '/setup/start/done' });
    await settle();
    expect(h.tab.title.textContent).toBe('Bright Side is set up');
    expect(h.tab.host.said).toContain('after three days with values');
    expect(h.tab.host.said).toContain('left out');
    expect(h.tab.host.said).not.toContain('The forecast of the yield');
    press(h, 'Go to Today');
    expect(h.path).toBe('/today');
  });

  it('says on an empty plant that there is no roof yet', async () => {
    const h = setup({ surfaces: [], path: '/setup/start/done' });
    await settle();
    expect(h.tab.title.textContent).toBe('No roof yet');
  });

  it('winks beside the house, and not with jokes switched off', async () => {
    const h = setup({ path: '/setup/start/house' });
    await settle();
    expect(h.tab.modelHead.said).toContain('It’s only a model');
    h.page.info = { forecast: null, no_humour: true };
    h.tab.update();
    expect(h.tab.modelHead.said).not.toContain('model');
    expect(h.tab.modelHead.said).toContain('Your house so far');
  });

  it('can be chosen by a plant that exists, and left again', async () => {
    const h = setup({ path: '/setup' });
    expect(h.tab.line.said).toContain('Step by step');
    h.tab.ways.items[1].click();
    await settle();
    expect(h.path).toBe('/setup/start/house');
    h.tab.ways.items[0].click();
    expect(h.path).toBe('/setup');
    expect(h.tab.list.children.length).toBeGreaterThan(0);
  });
});

describe('a new plant', () => {
  const pageAt = (path) => {
    const page = Object.assign(new BrightSidePage(), {
      _hass: { user: { is_admin: true }, themes: {} }, words, tab: 'today', isConnected: true,
      _route: { prefix: '/bright-side', path }, card: { trouble: 'noSurface', readPlant: () => ({ surfaces: [] }) },
      classList: new FakeElement('div').classList, main: new FakeElement('main'), place: new FakeElement('div'),
      notice: new FakeElement('div'), wait: new FakeElement('div'), content: new FakeElement('div'), before: new FakeElement('div'),
      tabs: new Map(), showTabs: () => {}, leaveFor: vi.fn(),
    });
    page.update();
    return page;
  };

  it('opens step by step from the sidebar', () => {
    expect(pageAt('').leaveFor).toHaveBeenCalledWith('/bright-side/setup/start');
  });

  it('offers both ways where somebody goes to Today', () => {
    const page = pageAt('/today');
    expect(page.leaveFor).not.toHaveBeenCalled();
    expect(links(page.wait).map((a) => a.textContent)).toEqual(['Step by step', 'Do it myself']);
  });
});
