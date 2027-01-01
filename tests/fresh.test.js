// A window with old code after an update: loaded anew once, and never while
// somebody works in it.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDom } from './fake_dom.js';

const MINUTE = 60_000;
const FILE = '../custom_components/bright_side/frontend/fresh.js';
const OLD = 'aaaaaaaaaaaa';
const NEW = 'bbbbbbbbbbbb';

let window;
let load;
let kept;

/** The module as a window has it that was just opened; the storage stays. */
const open = async () => {
  vi.resetModules();
  delete globalThis[Symbol.for('bright-side-holders')];
  window = fakeDom(vi);
  const module = await import(FILE);
  return { ...module, check: (served, options) => module.freshen(served, { loaded: OLD, load, ...options }) };
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 5, 15, 12) });
  load = vi.fn();
  kept = new Map();
  vi.stubGlobal('sessionStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => kept.delete(k) });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a window with the files of today', () => {
  it('stays, and so does one that cannot compare', async () => {
    const { check } = await open();
    expect(check(OLD)).toBeNull();
    expect(check(undefined)).toBeNull();
    expect(check(NEW, { loaded: null })).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('knows the folder it came from', async () => {
    const place = mkdtempSync(join(tmpdir(), 'bright-side-'));
    const folder = join(place, 'bright_side', NEW);
    mkdirSync(folder, { recursive: true });
    copyFileSync(new URL(FILE, import.meta.url), join(folder, 'fresh.js'));
    expect((await import(/* @vite-ignore */ join(folder, 'fresh.js'))).LOADED).toBe(NEW);
    expect((await open()).LOADED).toBeNull();
    rmSync(place, { recursive: true });
  });
});

describe('a window with old files', () => {
  it('is loaded anew, once for all cards on it', async () => {
    const { check } = await open();
    expect([check(NEW), check(NEW), check(NEW)]).toEqual([null, null, null]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('is not loaded again and again when that did not help', async () => {
    (await open()).check(NEW);
    for (let round = 0; round < 3; round++) expect((await open()).check(NEW)).toBe('stuck');
    expect(load).toHaveBeenCalledTimes(1);
    // The next update is another chance.
    expect((await open()).check('cccccccccccc')).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['cannot be read', () => { throw new Error('denied'); }, () => {}],
    ['cannot be written', () => null, () => { throw new Error('full'); }],
    ['forgets', () => null, () => {}],
  ])('is left to the person when the storage %s', async (_, getItem, setItem) => {
    vi.stubGlobal('sessionStorage', { getItem, setItem });
    expect((await open()).check(NEW)).toBe('stuck');
    expect(load).not.toHaveBeenCalled();
  });

  it('waits until nobody has touched it for a minute', async () => {
    const { check, watchHands } = await open();
    watchHands();
    for (const name of ['pointerdown', 'pointerup', 'keydown']) {
      window.dispatchEvent(new Event(name));
      vi.advanceTimersByTime(MINUTE - 1);
      expect(check(NEW)).toBe('updated');
    }
    expect(load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(check(NEW)).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('waits for what is not saved', async () => {
    const { check, holdWhile } = await open();
    let draft = true;
    const release = holdWhile(() => draft);
    expect(check(NEW)).toBe('updated');
    draft = false;
    holdWhile(() => false);
    expect(check(NEW)).toBeNull();
    draft = true;
    release();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('waits for an editor that another version of this module holds', async () => {
    const before = await open();
    vi.resetModules();
    const after = await import(FILE);
    const release = after.holdWhile(() => true);
    expect(before.check(NEW)).toBe('updated');
    release();
    expect(before.check(NEW)).toBeNull();
  });

  it('waits while a dashboard is being edited', async () => {
    const { check } = await open();
    expect(check(NEW, { busy: true })).toBe('updated');
    vi.stubGlobal('location', { search: '?edit=1' });
    expect(check(NEW)).toBe('updated');
    vi.stubGlobal('location', { search: '?kiosk' });
    expect(check(NEW)).toBeNull();
  });

  it.each([
    ['a text field', { localName: 'input', type: 'text' }, 'updated'],
    ['a long text', { localName: 'textarea' }, 'updated'],
    ['a code editor', { localName: 'div', isContentEditable: true }, 'updated'],
    ['a switch somebody tapped', { localName: 'input', type: 'checkbox' }, null],
    ['a button', { localName: 'button' }, null],
  ])('knows who is typing: the focus is in %s', async (_, field, said) => {
    const { check } = await open();
    vi.stubGlobal('document', { activeElement: { shadowRoot: { activeElement: { shadowRoot: { activeElement: field } } } } });
    expect(check(NEW)).toBe(said);
  });
});

describe('loading anew', () => {
  it('throws away the pages the service worker kept, and nothing else', async () => {
    const urls = ['/', '/lovelace/0?kiosk', '/bright-side/panels', '/static/icon.png', '/bright_side/aaaaaaaaaaaa/day.js', '/api/brands/x'];
    const cache = {
      keys: async () => urls.map((url) => ({ url: `http://ha.test${url}` })),
      delete: vi.fn(async () => true),
    };
    const reload = vi.fn();
    vi.stubGlobal('caches', { keys: async () => ['file-cache'], open: async () => cache });
    vi.stubGlobal('location', { reload, search: '' });
    await (await open()).freshenNow(NEW);
    expect(cache.delete.mock.calls.map(([{ url }]) => new URL(url).pathname)).toEqual(['/', '/lovelace/0', '/bright-side/panels']);
    expect(reload).toHaveBeenCalledTimes(1);
    // Whoever pressed the button and still has the old one hears what else helps.
    expect((await open()).check(NEW)).toBe('stuck');
  });

  it.each([
    ['does not answer', async () => { throw new TypeError('Failed to fetch'); }],
    ['has only a proxy in front that answers', async () => ({ ok: false })],
  ])('waits while Home Assistant %s, and tries again', async (_, fetch) => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload, search: '' });
    vi.stubGlobal('fetch', vi.fn(fetch));
    const { freshen, freshenNow } = await open();
    const check = () => freshen(NEW, { loaded: OLD });
    expect(check()).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    await freshenNow(NEW);
    expect(globalThis.fetch.mock.calls.map(([url]) => url)).toEqual(Array(2).fill(`/bright_side/${NEW}/fresh.js`));
    expect(reload).not.toHaveBeenCalled();

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })));
    expect(check()).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stays when somebody came while it asked, but not for the click on the button', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload, search: '' });
    const { freshen, freshenNow, watchHands } = await open();
    watchHands();
    freshen(NEW, { loaded: OLD });
    window.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).not.toHaveBeenCalled();
    expect(freshen(NEW, { loaded: OLD })).toBe('updated');
    await freshenNow(NEW);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does without such a cache', async () => {
    const reload = vi.fn();
    vi.stubGlobal('caches', undefined);
    vi.stubGlobal('location', { reload, search: '' });
    await (await open()).freshenNow(NEW);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
