// The areas of the editor of a card: one below the other, the first one open,
// and what is closed says what is set. Shared by the editors of both cards.

import { icon } from './icons.js';
import { html } from './picture.js';

export const AREA_STYLE = `
  /* One area below the other; what is closed says what is set. */
  .part { border-bottom: 1px solid var(--divider-color); }
  .part > button { display: flex; align-items: center; gap: 12px; box-sizing: border-box; width: 100%; min-height: 60px; margin: 0; padding: 8px 0; border: 0;
    border-radius: 8px; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
  .part > button > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .part :is(strong, small) { display: block; }
  .part small { font-size: 13px; color: var(--secondary-text-color); }
  .part .round { flex: none; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; background: var(--bs-soft); }
  .part > button > .symbol { color: var(--secondary-text-color); transition: rotate 0.15s; }
  .part > button[aria-expanded='true'] > .symbol { rotate: 180deg; }
  @media (hover: hover) { .part > button:hover { background: var(--bs-soft); } }
  .inside { padding: 4px 0 16px; }
  .foot { justify-content: space-between; }`;

/**
 * An area that opens and closes: { root, said }, `said` being the line under its
 * title that says what is set.
 */
export function areaPart({ name, symbol, title, open: from = false, children }) {
  const said = html('small');
  const inside = html('div', { className: 'inside', id: `inside-${name}` }, ...children);
  const head = html('button', { type: 'button', attributes: { 'aria-controls': inside.id } },
    html('i', { className: 'round' }, icon(symbol)),
    html('span', {}, html('strong', { textContent: title }), said), icon('down'));
  const open = (on) => {
    head.setAttribute('aria-expanded', String(on));
    inside.hidden = !on;
  };
  head.addEventListener('click', () => open(inside.hidden));
  open(from);
  return { root: html('section', { className: 'part' }, head, inside), said };
}
