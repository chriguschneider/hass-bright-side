// A window that stays open keeps the code it was opened with. After an update it
// would show the plant with the old one for weeks, above all a tablet on the
// wall. The integration says from which folder it serves its files now; when
// that is not the one this file came from, the window loads anew.

/** The folder these files came from, null outside of Home Assistant. */
export const LOADED = /\/bright_side\/([0-9a-f]+)\/[^/]+$/.exec(import.meta.url)?.[1] ?? null;

// For which folder this window was loaded anew already. Once has to be enough:
// when the old files come again, so they would the next time.
const TRIED = 'bright-side-loaded-anew';
// Somebody who touched the window a moment ago is not done yet.
const REST = 60_000;
// Inputs without half a sentence in them. They keep the focus after a tap, on a
// tablet until the next one.
const NO_TEXT = ['checkbox', 'radio', 'range', 'button', 'submit'];

// Shared by the modules of two versions: a page opened after the update lies
// around a card from before it.
const holders = (globalThis[Symbol.for('bright-side-holders')] ??= new Set());
let touched = -Infinity;
let watching = false;
let leaving = false;

/** Keep the window while `reason()` is true. Returns what ends that. */
export function holdWhile(reason) {
  holders.add(reason);
  return () => holders.delete(reason);
}

/** Notice from now on when somebody uses the window. */
export function watchHands() {
  if (watching) return;
  watching = true;
  const touch = () => (touched = Date.now());
  for (const name of ['pointerdown', 'pointerup', 'keydown']) window.addEventListener(name, touch, { capture: true, passive: true });
}

/** Whether something would be lost, or somebody interrupted. */
function inUse() {
  if ([...holders].some((reason) => reason()) || Date.now() - touched < REST) return true;
  // A dashboard that is being edited says so in its address.
  if (new URLSearchParams(globalThis.location?.search).get('edit') === '1') return true;
  let field = globalThis.document?.activeElement;
  while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
  return Boolean(field?.isContentEditable) || field?.localName === 'textarea' || (field?.localName === 'input' && !NO_TEXT.includes(field.type));
}

/**
 * Compare the folder the integration serves with the own one, and load the
 * window anew when it may be. Returns what to tell the person in front of it:
 * null, 'updated' while the window is in use, 'stuck' when loading did not help.
 */
export function freshen(served, { loaded = LOADED, busy = false, load = loadAnew } = {}) {
  if (!served || !loaded || served === loaded || leaving) return null;
  // Without a memory it could go on for ever.
  if (remembered() === served) return 'stuck';
  if (busy || inUse()) return 'updated';
  if (!remember(served)) return 'stuck';
  leaving = true;
  attempt(served, load, () => !inUse());
  return null;
}

/** Load the window anew, or be ready for the next time when it could not be. */
async function attempt(served, load, mayLeave) {
  if ((await load(served, mayLeave)) !== false) return;
  forget();
  leaving = false;
}

/** For the button: somebody decided it. */
export function freshenNow(served, { load = loadAnew } = {}) {
  remember(served);
  return attempt(served, load, () => true);
}

function remembered() {
  try {
    return sessionStorage.getItem(TRIED);
  } catch {
    return null;
  }
}

function remember(served) {
  try {
    sessionStorage.setItem(TRIED, served);
  } catch {
    // Switched off, or full.
  }
  return remembered() === served;
}

function forget() {
  try {
    sessionStorage.removeItem(TRIED);
  } catch {
    // Then nothing was remembered either.
  }
}

/**
 * Whether the new files can be had right now. A window loaded anew while Home
 * Assistant restarts shows an error of the browser, and nothing brings it back.
 */
async function isServed(served) {
  try {
    return (await fetch(`/bright_side/${served}/fresh.js`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })).ok;
  } catch {
    return false;
  }
}

/**
 * The service worker of Home Assistant keeps pages and may answer with the one
 * from before the update, which names the old files. Files have an ending.
 */
async function dropPages() {
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const { pathname } = new URL(request.url);
      if (!pathname.startsWith('/api/') && !/\.\w+$/.test(pathname)) await cache.delete(request);
    }
  }
}

/** False when it has to wait: no answer, or somebody came in between. */
async function loadAnew(served, mayLeave) {
  if (!(await isServed(served)) || !mayLeave()) return false;
  try {
    await dropPages();
  } catch {
    // There is no such cache without HTTPS.
  }
  location.reload();
  return true;
}
