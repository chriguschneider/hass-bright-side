// A window that was open during an update: the page is new, the card element
// on it is the one of the version before.
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSidePage, NEWER } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const FRONTEND = new URL('../custom_components/bright_side/frontend/', import.meta.url);

// What the element of 0.1.0-beta.2 has of all the page asks of its card.
const THEN = [
  'addEventListener', 'arrange', 'correct', 'freshenNow', 'hass', 'hidden', 'insight', 'mayAccept', 'onPage', 'openCell',
  'plantId', 'question', 'retry', 'setConfig', 'stale', 'trouble',
];

beforeEach(() => fakeDom(vi));
afterEach(() => vi.unstubAllGlobals());

function pageWith(card) {
  const page = new BrightSidePage();
  Object.assign(page, {
    card, tab: 'today', info: { no_humour: false }, words: pageTextFor('en'), notice: new FakeElement('div'),
    main: new FakeElement('main'), place: new FakeElement('div'), content: new FakeElement('div'), before: new FakeElement('div'),
    classList: { toggle: vi.fn() }, _hass: { themes: {} }, showTabs: vi.fn(),
    judge: () => ({ total: 2, compared: 2, good: 2, mute: false, looks: [] }),
  });
  page.tabs.set('today', { root: new FakeElement('div'), update: vi.fn() });
  return page;
}

const insight = () => ({ settled: true, values: { up: true, over: false }, plant: {} });

describe('the card of the version before', () => {
  it('does not stop the page, which says that it has to be reloaded', () => {
    const page = pageWith({ insight: insight(), trouble: null, stale: null, freshenNow: vi.fn() });
    expect(() => page.update()).not.toThrow();
    expect(page.tabs.get('today').update).toHaveBeenCalled();
    expect(page.notice.said).toContain(pageTextFor('en')('staleUpdated'));
    expect(page.notice.said).toContain(pageTextFor('en')('reload'));
  });

  it('shows its panels as before, without the methods of a later version', () => {
    // That of 0.1.0-beta.3: it lights single panels, and knows nothing of surfaces.
    const card = { insight: insight(), trouble: null, stale: null, freshenNow: vi.fn(), setQuips: vi.fn(), setWeak: vi.fn(), highlight: vi.fn() };
    const page = pageWith(card);
    const key = JSON.stringify(['roof', '1']);
    const silent = JSON.stringify(['roof', '2']);
    page.judge = () => ({ total: 2, compared: 2, good: 1, mute: false, looks: [{ cell: { key } }, { cell: { key: silent }, silent: 'now' }] });
    expect(() => page.update()).not.toThrow();
    expect(card.setWeak).toHaveBeenLastCalledWith([key]);
    expect(page.notice.said).toContain(pageTextFor('en')('staleUpdated'));
  });

  it('keeps what that card found out about itself', () => {
    const page = pageWith({ insight: insight(), trouble: null, stale: 'staleStuck', freshenNow: vi.fn() });
    page.update();
    expect(page.notice.said).toContain(pageTextFor('en')('staleStuck'));
  });

  it('says nothing about a card of this version', () => {
    const card = { insight: insight(), trouble: null, stale: null, ...Object.fromEntries(NEWER.map((name) => [name, vi.fn()])) };
    const page = pageWith(card);
    page.update();
    expect(page.notice.said).toBe('');
  });
});

it('asks nothing of its card that an older one could not answer', () => {
  const sources = readdirSync(FRONTEND).filter((name) => /^(page-.*|bright-side-page)\.js$/.test(name))
    .map((name) => readFileSync(new URL(name, FRONTEND), 'utf8')).join('\n');
  const asked = [...sources.matchAll(/\bcard\??\.([a-zA-Z_]\w*)(\??\.?\()?/g)].map(([, name, call]) => ({ name, call }));
  const unknown = asked.filter(({ name }) => !THEN.includes(name) && !NEWER.includes(name) && !['js', 'parked'].includes(name));
  expect(unknown.map(({ name }) => name)).toEqual([]);
  // Newer ones are called only where the method is there.
  expect(asked.filter(({ name, call }) => NEWER.includes(name) && call && !call.startsWith('?.'))).toEqual([]);
});
