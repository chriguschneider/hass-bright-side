// Building blocks of the page: boxes, rows, and one of a few.

import { icon, logo } from './icons.js';
import { ask, button, isPlain, keep, modal, neighbour, outcome } from './look.js';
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
 * Only the chosen one is reached with Tab, the arrow keys go on from there. They
 * choose at once, or with `careful` only move: for what is stored when chosen.
 */
export function choice({ label, options, run, careful = false }) {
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
    if (!careful) run(next.dataset.value);
  });
  const show = (value) => {
    for (const item of items) {
      const chosen = item.dataset.value === String(value);
      item.setAttribute('aria-checked', String(chosen));
      item.tabIndex = chosen ? 0 : -1;
    }
  };
  return { root, show, items };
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

// Several can be on the page at once.
let count = 0;

/**
 * A row to choose one of many from, which works like a switch: at once, and it
 * goes back and says why when that fails. `run` takes the new value, `sure` is
 * a question for it or null, `done` and `failed` say what came of it. What is
 * returned has `fill({ text, options, value })`; an option is [value, text], or
 * { label, options } for a group of them. `hush` ends what was said.
 */
export function pick({ title, sure, run, done, failed }) {
  const id = `bs-pick-${++count}`;
  const says = html('small');
  const list = html('select', { attributes: { 'aria-label': title, 'aria-describedby': id } });
  const note = html('p', { id, className: 'answer', attributes: { role: 'status' } });
  const root = html('div', { className: 'pick' },
    html('div', { className: 'row setting' }, html('span', { className: 'text' }, html('strong', { textContent: title }), says), list), note);
  let state = '';
  let working = false;
  const option = ([value, textContent]) => html('option', { value, textContent });
  const tell = (said) => {
    root.classList.toggle('wrong', said?.ok === false);
    list.setAttribute('aria-invalid', String(said?.ok === false));
    note.replaceChildren(...outcome(said));
  };
  list.addEventListener('change', async () => {
    const { value } = list;
    const question = sure?.(value);
    if (working || value === state || (question && !(await ask(list, question)))) {
      list.value = state;
      return;
    }
    working = true;
    tell(null);
    list.setAttribute('aria-busy', 'true');
    try {
      await run(value);
      state = value;
      tell({ ok: true, text: done(value) });
    } catch (error) {
      tell({ ok: false, text: failed(error, value) });
    }
    working = false;
    list.setAttribute('aria-busy', 'false');
    list.value = state;
  });
  const fill = ({ text = '', options, value }) => {
    if (says.textContent !== text) says.textContent = text;
    says.hidden = !text;
    keep(list, options, () => options.map((o) => (Array.isArray(o) ? option(o) : html('optgroup', { label: o.label }, ...o.options.map(option)))));
    // Changed elsewhere: what was said about the last choice is over.
    if (value !== state && !working) tell(null);
    state = value;
    if (!working) list.value = state;
  };
  return { root, list, fill, hush: () => tell(null) };
}

/** The way back from something that was opened over the page. */
export const wayBack = (text, run) => button({ text, symbol: 'back', className: 'plain back', focus: 'back', run });

/** What a row ends with that opens something. */
export const arrow = () => icon('more');

/** Enter in a field of `root` does what the button does, as in every form. */
export function onEnter(root, done) {
  root.addEventListener('keydown', (event) => {
    const { localName, type } = event.target;
    if (event.key !== 'Enter' || localName !== 'input' || type === 'checkbox' || !isPlain(event)) return;
    event.preventDefault();
    done.click();
  });
}

/**
 * A row that opens a dialog for what has more than one control, or a text:
 * `run(row)` opens it. `fill(text)` says what is set, `tell(said)` what came of it.
 */
export function opens({ title, focus, run }) {
  const says = html('small');
  const note = html('p', { className: 'answer', attributes: { role: 'status' } });
  const row = html('button', { type: 'button', className: 'row' }, html('span', { className: 'text' }, html('strong', { textContent: title }), says), arrow());
  row.dataset.focus = focus;
  row.addEventListener('click', () => run(row));
  return {
    root: html('div', {}, row, note),
    fill: (text) => {
      if (says.textContent !== text) says.textContent = text;
    },
    tell: (said) => note.replaceChildren(...outcome(said)),
  };
}

/**
 * Ask for what makes sense only together: `content` in a dialog with two
 * buttons. `run(button)` stores it and resolves to whether that happened; when
 * it throws the dialog stays, and `failed(error)` says what to write below.
 * Resolves to whether it was stored.
 */
export function form(opener, { title, content, no, yes, busy, run, failed }) {
  return new Promise((resolve) => {
    const id = `bs-form-${++count}`;
    const note = html('p', { className: 'answer', attributes: { role: 'status' } });
    let working = false;
    const save = button({
      text: yes, busy, className: 'main',
      run: async () => {
        working = true;
        note.replaceChildren();
        leave.setAttribute('aria-disabled', 'true');
        try {
          if (await run(save)) open.close(true);
        } catch (error) {
          note.replaceChildren(...outcome({ ok: false, text: failed(error) }));
        } finally {
          working = false;
          leave.setAttribute('aria-disabled', 'false');
        }
      },
    });
    const leave = button({ text: no, run: () => working || open.close() });
    onEnter(content, save);
    const open = modal(opener, {
      attributes: { 'aria-labelledby': id },
      children: [html('h2', { id, textContent: title }), content, note, html('div', { className: 'buttons' }, leave, save)],
      // What was typed is not lost by a tap beside it, and what is being stored is waited for.
      firm: () => !working,
      ended: (stored) => resolve(Boolean(stored)),
    });
  });
}
