// Building blocks of the page: boxes, rows, and one of a few.

import { icon, logo } from './icons.js';
import { ask, button, isPlain, neighbour, outcome } from './look.js';
import { html, quipped } from './picture.js';

export { Chart, topOf } from './chart.js';
export { button, failure, gently, keep, outcome, shapes } from './look.js';

/** Where surfaces, sources and sensors are set up. */
export const SETTINGS = '/config/integrations/integration/bright_side';

/** A box. `value` stands at the right of its title. */
export function box(title, ...children) {
  const [text, value] = [title].flat();
  const head = html('h2', { textContent: text });
  return html('section', { className: 'box' },
    value === undefined ? head : html('div', { className: 'top' }, head, html('span', { className: 'value', textContent: value })), ...children);
}

/** What a tab says that has nothing to show: the icon, one sentence, and what to do about it. */
export const empty = (text, action, aside) =>
  html('section', { className: 'box empty' }, logo(), html('p', { textContent: text }, ...(aside ? [' ', aside] : [])), action);

/** Names and values, one below the other. */
export const rows = (pairs) =>
  html('dl', {}, ...pairs.map(([name, value]) =>
    html('div', {}, html('dt', { textContent: name }), value instanceof Node ? html('dd', {}, value) : html('dd', { textContent: value }))));

/** The two lines of a row; the second one says what is set, or how it is. */
export const lines = (title, text, said) =>
  html('span', { className: 'text' }, quipped(html('strong', { textContent: title }), said), text ? html('small', { textContent: text }) : null);

/**
 * One of a few, all of them visible: { label, options: [[value, text]], run }.
 * Only the chosen one is reached with Tab, the arrow keys go on from there.
 */
export function choice({ label, options, run }) {
  const items = options.map(([value, text]) => {
    const item = html('button', { type: 'button', textContent: text, attributes: { role: 'radio' } });
    item.dataset.value = value;
    item.addEventListener('click', () => run(value));
    return item;
  });
  const root = html('div', { className: 'choice', attributes: { role: 'radiogroup', 'aria-label': label } }, ...items);
  root.addEventListener('keydown', (event) => {
    const next = isPlain(event) && neighbour(event.key, items, event.target);
    if (!next) return;
    event.preventDefault();
    next.focus();
    run(next.dataset.value);
  });
  const show = (value) => {
    for (const item of items) {
      const chosen = item.dataset.value === String(value);
      item.setAttribute('aria-checked', String(chosen));
      item.tabIndex = chosen ? 0 : -1;
    }
  };
  return { root, show };
}

/**
 * A switch: it works at once, and goes back and says why when that fails.
 * `run` takes the new state; with `sure` it asks before it is turned off.
 * `done` says what came of it when it worked, `art` stands before the knob, and
 * `set` of what is returned follows a change made elsewhere.
 */
export function toggle({ title, text, on, sure, art, run, done, failed }) {
  const knob = html('button', { type: 'button', className: 'switch', attributes: { role: 'switch', 'aria-label': title } });
  const note = html('p', { className: 'answer', attributes: { role: 'status' } });
  let state = on;
  let working = false;
  const show = (value) => {
    knob.setAttribute('aria-checked', String(value));
    knob.setAttribute('aria-disabled', String(working));
  };
  const change = async () => {
    if (working || (state && sure && !(await ask(knob, sure)))) return;
    working = true;
    note.replaceChildren();
    show(!state);
    try {
      await run(!state);
      state = !state;
      if (done) note.replaceChildren(...outcome({ ok: true, text: done(state) }));
    } catch (error) {
      note.replaceChildren(...outcome({ ok: false, text: failed(error) }));
    }
    working = false;
    show(state);
  };
  knob.addEventListener('click', change);
  show(state);
  const root = html('div', {}, html('div', { className: 'row' }, lines(title, text), art, knob), note);
  root.set = (value) => {
    if (working || value === state) return false;
    state = value;
    show(state);
    return true;
  };
  return root;
}

/** The way back from something that was opened over the page. */
export const wayBack = (text, run) => button({ text, symbol: 'back', className: 'plain back', focus: 'back', run });

/** What a row ends with that opens something. */
export const arrow = () => icon('more');
