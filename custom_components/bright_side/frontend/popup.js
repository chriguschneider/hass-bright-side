// The pop-up of the card. Home Assistant opens and closes it like its own
// dialogs (`show-dialog`), so the back gesture closes it too. The window is
// the one of the browser: it keeps the focus inside, closes with Escape and
// lies above everything, whatever Home Assistant builds its dialogs from.

import { Chart, CHART_STYLE } from './chart.js';
import { COLORS, DARK_COLORS, PAGE_COLORS, PAGE_DARK_COLORS } from './colors.js';
import { icon, mark } from './icons.js';
import { back, button, keep, LOOK, shapes, withdraw } from './look.js';
import { html, quipped } from './picture.js';

export const DIALOG_TAG = 'bright-side-dialog';

const STYLE = `
  dialog {${COLORS} }
  .dark dialog {${DARK_COLORS} }
  .page dialog {${PAGE_COLORS} }
  .page.dark dialog {${PAGE_DARK_COLORS} }
  ${LOOK}
  ${CHART_STYLE}
  .window { box-sizing: border-box; border: 0; padding: 0; margin: auto; width: min(480px, 100vw - 32px); max-width: none; max-height: 90dvh;
    overflow: auto; overscroll-behavior: contain; color: var(--primary-text-color);
    background: var(--ha-dialog-surface-background, var(--card-background-color, #fff));
    border-radius: 16px; box-shadow: 0 3px 10px rgba(0, 0, 0, 0.3);
    --bs-paper: var(--ha-dialog-surface-background, var(--card-background-color, #fff));
    font: 400 15px/1.4 var(--ha-font-family-body, Roboto, system-ui, sans-serif); }
  .window::backdrop { background: var(--mdc-dialog-scrim-color, rgba(0, 0, 0, 0.5)); }
  .inner { padding: 8px 16px calc(16px + env(safe-area-inset-bottom)); }
  header { display: flex; align-items: center; gap: 8px; min-height: 44px; margin-bottom: 8px; }
  header h2 { flex: 1; min-width: 0; margin: 0; font-size: 18px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; outline: none; }
  .button.close { margin-right: -8px; color: inherit; }
  .plot { height: 120px; }
  .chart { margin-bottom: 8px; }
  dl { margin: 0; }
  dl div { display: flex; justify-content: space-between; gap: 16px; padding: 12px 0; border-top: 1px solid var(--divider-color); }
  dt { color: var(--secondary-text-color); }
  dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
  .note { align-items: flex-start; margin: 8px 0 0; }
  .quip { color: var(--secondary-text-color); font-weight: 400; white-space: nowrap; }
  .inner > .buttons { justify-content: flex-end; margin-top: 16px; }
  [hidden] { display: none !important; }

  .bubble .window { margin: auto auto 0; border-radius: 32px 32px 0 0;
    background: var(--ha-card-background, var(--card-background-color, #fff));
    --bs-paper: var(--ha-card-background, var(--card-background-color, #fff)); }
  .bubble .inner { padding-inline: 24px; }
  /* From below over the full width where there is no room beside it. */
  @media (max-width: 600px) {
    .window { width: 100vw; margin: auto 0 0; border-radius: 16px 16px 0 0; }
  }
  .window { transition: translate 0.28s cubic-bezier(0.2, 0.8, 0.2, 1), display 0.28s allow-discrete, overlay 0.28s allow-discrete; }
  @media (max-width: 600px) { .window:not([open]) { translate: 0 100%; } @starting-style { .window[open] { translate: 0 100%; } } }
  .bubble .window:not([open]) { translate: 0 100%; }
  @starting-style { .bubble .window[open] { translate: 0 100%; } }
`;

const Base = globalThis.HTMLElement ?? class {};

/**
 * `showDialog` takes { look, dark, page, words, model, opener, opened, closed };
 * `page` when it was opened from the page and has its colours.
 *
 * A model is what the pop-up shows: { title, chart, rows: [[name, value, quip?]],
 * note, mark, buttons: [{ name, text, className, sure, run }] }. The card calls
 * `update` with a new one whenever a value changes.
 */
export class BrightSideDialog extends Base {
  showDialog(params) {
    if (this._dialog?.open) this.closeDialog();
    this._params = params;
    // Asked now: what is rebuilt meanwhile is in no document any more.
    this._around = params.opener?.getRootNode?.();
    // Newer versions of Home Assistant add the element after this call.
    if (this.isConnected) this._show();
  }

  connectedCallback() {
    if (this._params && !this._dialog?.open) this._show();
  }

  disconnectedCallback() {
    this.closeDialog();
  }

  /** Called by Home Assistant on the back gesture, and by everything here. */
  closeDialog() {
    const params = this._params;
    if (!params) return true;
    this._params = null;
    withdraw();
    this._dialog?.close();
    params.closed();
    back(params.opener, this._around)?.focus?.({ preventScroll: true });
    this.dispatchEvent(new CustomEvent('dialog-closed', { bubbles: true, composed: true, detail: { dialog: DIALOG_TAG } }));
    return true;
  }

  _show() {
    const { words, look, dark, page, model } = this._params;
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    const close = html('button', { type: 'button', className: 'button plain round close', attributes: { 'aria-label': words('close') }, onclick: () => this.closeDialog() },
      icon('close'));
    const parts = (this._parts = {
      title: html('h2', { id: 'title', tabIndex: -1 }),
      chart: new Chart(),
      wait: html('div'),
      rows: html('dl'),
      note: html('p', { className: 'note', attributes: { role: 'status' } }),
      buttons: html('div', { className: 'buttons' }),
    });
    const dialog = (this._dialog = html('dialog', { className: 'window', attributes: { 'aria-labelledby': 'title' } },
      html('div', { className: 'inner' },
        html('header', {}, parts.title, close),
        parts.wait, parts.chart.root, parts.rows, parts.note, parts.buttons)));
    // Escape: close the way everything else does, so the history follows.
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.closeDialog();
    });
    // The content covers all of the window, so a click on it is one beside it.
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) this.closeDialog();
    });
    // Home Assistant listens for keys of its own.
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    root.replaceChildren(html('style', { textContent: STYLE }), html('div', { className: [look, dark && 'dark', page && 'page'].filter(Boolean).join(' ') }, dialog));
    this._buttons = null;
    this.update(model);
    dialog.showModal();
    parts.title.focus();
    this._params.opened(this);
  }

  update(model) {
    if (!this._params) return;
    const { title, chart, rows, note, mark: state, buttons } = model;
    const parts = this._parts;
    parts.title.textContent = title;
    const waiting = Boolean(chart?.waiting);
    keep(parts.wait, waiting, () => (waiting ? [shapes(this._params.words, ['100%', '120px'])] : []));
    parts.chart.root.hidden = !chart || waiting;
    if (chart && !waiting) parts.chart.update(chart);
    keep(parts.rows, rows, () => rows.map(([name, value, said]) =>
      html('div', {}, html('dt', { textContent: name }), quipped(html('dd', { textContent: value }), said))));
    keep(parts.note, [note, state], () => (note ? [state ? mark(state) : null, html('span', { textContent: note })] : []));
    // Kept while they are the same: a button that is rebuilt with every new
    // value loses the focus and the click that is just happening.
    const names = buttons.map((b) => b.name).join();
    if (this._buttons !== names) {
      this._buttons = names;
      parts.buttons.replaceChildren(...buttons.map((b) => button({ ...b, focus: b.name })));
    }
    parts.buttons.hidden = !buttons.length;
  }
}

if (globalThis.customElements && !globalThis.customElements.get(DIALOG_TAG)) {
  globalThis.customElements.define(DIALOG_TAG, BrightSideDialog);
}

/** Open the pop-up through Home Assistant, or alone where there is none. */
export function openDialog(from, params) {
  if (document.querySelector('home-assistant')) {
    from.dispatchEvent(new CustomEvent('show-dialog', {
      bubbles: true,
      composed: true,
      detail: { dialogTag: DIALOG_TAG, dialogImport: () => Promise.resolve(), dialogParams: params },
    }));
    return;
  }
  const element = document.querySelector(DIALOG_TAG) ?? document.createElement(DIALOG_TAG);
  document.body.append(element);
  element.showDialog(params);
}
