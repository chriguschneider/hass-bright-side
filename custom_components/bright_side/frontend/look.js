// What card, editor, pop-ups and page have in common: buttons, questions,
// marks, and what is said while something loads or when it failed. The shapes
// are those of all extensions of this family (docs/home-assistant-design in
// https://github.com/chriguschneider/repo-standard); their values are copied here.

import { DARK_COLORS } from './colors.js';
import { icon, mark } from './icons.js';
import { html } from './picture.js';

// Seconds in which nothing is said about loading.
const PATIENCE = '1s';

/** The frame of a card on a dashboard, in either look. */
export const FRAME_STYLE = `
  /* On a page of its own nobody may have loaded the card of Home Assistant. */
  ha-card:not(:defined) { display: block; background: var(--ha-card-background, var(--card-background-color, #fff));
    border: 1px solid var(--divider-color); border-radius: var(--ha-card-border-radius, 12px); }
  ha-card.dark {${DARK_COLORS} }
  ha-card.home-assistant { --bs-block: color-mix(in srgb, var(--bs-panel) 8%, transparent);
    --bs-line: color-mix(in srgb, var(--bs-panel) 45%, transparent); }
  /* The page gives it the corners and the edge of the boxes beside it. */
  ha-card.bubble { border: var(--bs-edge, 0); border-radius: var(--bs-corner, 32px); }`;

export const LOOK = `
  .symbol { flex: none; display: block; width: 20px; height: 20px; fill: currentColor; }
  .button { font: inherit; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px;
    margin: 0; padding: 4px 18px; border: 0; border-radius: 22px; text-align: center; background: var(--bs-soft); color: inherit; cursor: pointer; text-decoration: none;
    -webkit-tap-highlight-color: transparent; }
  .button.main { background: var(--bs-act); color: var(--bs-on-act); font-weight: 600; }
  .button.danger { background: var(--bs-danger); color: #fff; font-weight: 600; }
  .button.plain { padding: 4px 12px; background: none; color: var(--bs-act-text); font-weight: 600; }
  .button.round { flex: none; width: 44px; padding: 0; border-radius: 50%; }
  .button:is([aria-disabled='true'], :disabled) { opacity: 0.45; cursor: default; }
  .button.busy { opacity: 1; }
  @media (hover: hover) { .button:not([aria-disabled='true'], :disabled):hover { box-shadow: inset 0 0 0 99px var(--bs-soft); } }
  .button:not([aria-disabled='true'], :disabled):active { box-shadow: inset 0 0 0 99px var(--bs-soft-strong); }
  .busy > .turning { box-sizing: border-box; width: 16px; height: 16px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%;
    animation: bs-turn 1s linear infinite; }
  @keyframes bs-turn { to { transform: rotate(1turn); } }
  .buttons { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }
  :is(a, button, select, input, .plot):focus-visible { outline: 2px solid var(--bs-act-text); outline-offset: 2px; }

  i.mark { flex: none; display: grid; place-items: center; box-sizing: border-box; width: 20px; height: 20px; border-radius: 50%; }
  i.mark .symbol { width: 14px; height: 14px; }
  i.mark.ok { background: var(--bs-ok); color: #fff; }
  i.mark.notice { background: var(--bs-notice); color: #212121; }
  i.mark.problem { background: var(--bs-problem); color: #fff; }
  i.mark.unknown { border: 2px dashed var(--secondary-text-color); }
  i.mark.unknown .symbol { width: 12px; height: 12px; }
  .note { display: flex; align-items: center; gap: 8px; margin: 0; }
  .note:empty { display: none; }
  /* What came of a button, right below it. */
  .answer { display: flex; align-items: center; gap: 8px; margin: 8px 0 0; font-size: 13px; color: var(--secondary-text-color); }
  .answer:empty { margin: 0; }
  .answer .symbol { width: 16px; height: 16px; }
  .answer:has(i.mark.problem) { padding: 8px 12px; border-radius: 8px; background: var(--bs-problem-soft); color: inherit; }

  .failure { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 16px; border-radius: 8px; background: var(--bs-problem-soft); }
  .failure > span { flex: 1 1 180px; min-width: 0; }
  .failure small { display: block; font-size: 13px; }
  .shapes { display: grid; gap: 12px; animation: bs-appear 0.2s ${PATIENCE} backwards; }
  .shape { display: block; min-height: 16px; border-radius: 8px; background: var(--bs-soft); animation: bs-breathe 1.6s ease-in-out infinite alternate; }
  @keyframes bs-appear { from { opacity: 0; } }
  @keyframes bs-breathe { to { opacity: 0.4; } }

  dialog.question { box-sizing: border-box; width: min(480px, 100vw - 32px); max-width: none; margin: auto; padding: 16px; border: 0; border-radius: 16px;
    background: var(--card-background-color, #fff); color: var(--primary-text-color); box-shadow: 0 3px 10px rgba(0, 0, 0, 0.3);
    font: 400 15px/1.4 var(--ha-font-family-body, Roboto, system-ui, sans-serif); }
  dialog.question::backdrop { background: var(--mdc-dialog-scrim-color, rgba(0, 0, 0, 0.5)); }
  dialog.question h2 { margin: 0 0 8px; font-size: 18px; font-weight: 600; line-height: 1.3; color: inherit; overflow-wrap: anywhere; }
  dialog.question p { margin: 0; color: inherit; }
  dialog.question .buttons { justify-content: flex-end; margin-top: 16px; }
  @media (max-width: 600px) {
    dialog.question { width: 100vw; margin: auto 0 0; border-radius: 16px 16px 0 0; padding-bottom: max(16px, env(safe-area-inset-bottom)); }
  }
  @media (prefers-reduced-motion: reduce) { :not(.shapes) { animation: none !important; transition: none !important; } }
`;

/** How to scroll: not in a movement for somebody who does not want any. */
export const gently = () =>
  (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/**
 * Fill `host` anew, but only if `says` differs from the last time. States
 * arrive every few seconds; rebuilding would end a selection of text, and a
 * click that is just happening.
 */
export function keep(host, says, build) {
  const key = JSON.stringify(says);
  if (host.says === key) return;
  host.says = key;
  const focus = host.getRootNode().activeElement?.dataset?.focus;
  host.replaceChildren(...build().filter((child) => child !== null && child !== undefined));
  if (focus) host.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

/**
 * A button. While `run` is at work it turns, says `busy` and cannot be pressed
 * again. One with `sure` ({ question, text, no, yes }, or a function that returns
 * it or null) asks before it does anything; that is for what cannot be undone. `focus` names it, so that it
 * keeps the focus when its box is filled anew.
 */
export function button({ text, label = text, symbol, sure, focus, busy = text, run, className = '' }) {
  const words = html('span', { textContent: text });
  const element = html('button', { type: 'button', className: `button ${className}`.trim() }, symbol ? icon(symbol) : null, words);
  if (label !== text) element.setAttribute('aria-label', label);
  if (focus) element.dataset.focus = focus;
  const work = (on) => {
    element.classList.toggle('busy', on);
    element.setAttribute('aria-disabled', String(on));
    words.textContent = on ? busy : text;
    if (on) element.prepend(html('i', { className: 'turning' }));
    else element.firstChild.remove();
  };
  element.addEventListener('click', async () => {
    if (element.classList.contains('busy')) return;
    const question = typeof sure === 'function' ? sure() : sure;
    if (question && !(await ask(element, question))) return;
    const done = run(element);
    if (typeof done?.then !== 'function') return;
    work(true);
    try {
      await done;
    } finally {
      work(false);
    }
  });
  return element;
}

// How to take back the questions that are open.
const asked = new Set();

/**
 * Close what is being asked, as a no: what it was asked from is going away. A
 * question lies above everything and would outlive it.
 */
export const withdraw = () => [...asked].forEach((end) => end());

/**
 * Ask before something that cannot be undone. Resolves to whether it may be
 * done. Closing the question in any other way is a no.
 */
export function ask(opener, { question, text, no, yes, harmless = false }) {
  return new Promise((resolve) => {
    const keepIt = button({ text: no, run: () => open.close(false) });
    const open = modal(opener, {
      attributes: { 'aria-labelledby': 'bs-question', 'aria-describedby': 'bs-consequence' },
      children: [
        html('h2', { id: 'bs-question', textContent: question }),
        html('p', { id: 'bs-consequence', textContent: text }),
        html('div', { className: 'buttons' }, keepIt, button({ text: yes, className: harmless ? 'main' : 'danger', run: () => open.close(true) })),
      ],
      ended: (said) => resolve(Boolean(said)),
    });
    keepIt.focus();
  });
}

/**
 * Open a dialog above everything. `close(value)` of what is returned ends it,
 * and `ended` gets that value, undefined when it was closed in another way or
 * taken back. With `firm` it stays when somebody taps beside it, and while that
 * returns false it does not listen to Escape either.
 */
export function modal(opener, { attributes, children, ended, firm }) {
  const inside = opener.closest?.('dialog')?.parentNode ?? opener.getRootNode();
  const dialog = html('dialog', { className: 'question', attributes });
  let value;
  dialog.append(...children);
  // Neither a pop-up around it nor Home Assistant has to hear of its keys.
  for (const name of ['keydown', 'cancel', 'click']) {
    dialog.addEventListener(name, (event) => {
      event.stopPropagation();
      if (name === 'cancel' && firm?.() === false) event.preventDefault();
      if (name === 'click' && !firm && event.target === dialog && beside(dialog, event)) dialog.close();
    });
  }
  const end = () => {
    asked.delete(end);
    dialog.remove();
    ended(value);
  };
  dialog.addEventListener('close', (event) => {
    event.stopPropagation();
    // It was taken back, and the focus is somewhere else by now.
    if (!asked.has(end)) return;
    end();
    back(opener, inside)?.focus({ preventScroll: true });
  });
  asked.add(end);
  (inside.body ?? inside).append(dialog);
  dialog.showModal();
  return {
    dialog,
    close: (said) => {
      value = said;
      dialog.close();
    },
  };
}

/** What a question or a pop-up was opened from, or what took its place inside of `inside` meanwhile. */
export function back(opener, inside) {
  if (!opener || opener.isConnected) return opener;
  const { focus } = opener.dataset;
  return focus ? inside.querySelector(`[data-focus="${CSS.escape(focus)}"]`) : null;
}

/** Whether a click was on what is around a dialog, and not on its own edge. */
function beside(dialog, { clientX: x, clientY: y }) {
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  return x < left || x > right || y < top || y > bottom;
}

/** What does not work, why, and a way to try again. */
export function failure(words, { what, why, retry }) {
  return html('div', { className: 'failure', attributes: { role: 'status' } }, mark('problem'),
    html('span', {}, html('strong', { textContent: what }), why ? html('small', { textContent: why }) : null),
    button({ text: words('again'), symbol: 'again', focus: 'again', run: retry }));
}

/** Grey shapes of what is coming, after a second of nothing. `sizes`: [width, height] in CSS. */
export function shapes(words, ...sizes) {
  return html('div', { className: 'shapes', attributes: { role: 'status', 'aria-label': words('loading') } }, ...sizes.map(([width, height]) => {
    const shape = html('i', { className: 'shape' });
    Object.assign(shape.style, { width, height });
    return shape;
  }));
}

/** What came of something, in its place. `said`: { ok, text }, or null for nothing. */
export const outcome = (said) => (said?.text ? [said.ok ? icon('ok') : mark('problem'), html('span', { textContent: said.text })] : []);

/** Whether a key is meant for the page: with one of these Alt goes back, and Ctrl or Meta belong to browser and system. */
export const isPlain = ({ altKey, ctrlKey, metaKey }) => !(altKey || ctrlKey || metaKey);

/**
 * The item a key moves to in a group where only one can be reached with Tab;
 * undefined for any other key.
 */
export function neighbour(key, items, item) {
  const at = items.indexOf(item);
  const last = items.length - 1;
  const to = {
    ArrowRight: at === last ? 0 : at + 1, ArrowDown: at === last ? 0 : at + 1,
    ArrowLeft: at ? at - 1 : last, ArrowUp: at ? at - 1 : last, Home: 0, End: last,
  }[key];
  return items[to];
}
