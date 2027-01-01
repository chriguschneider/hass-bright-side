// The pop-up of the card. Home Assistant opens and closes it like its own
// dialogs (`show-dialog`), so the back gesture closes it too. The window is
// the one of the browser: it keeps the focus inside, closes with Escape and
// lies above everything, whatever Home Assistant builds its dialogs from.

import { COLORS, DARK_COLORS } from './colors.js';
import { html, svg } from './picture.js';

export const DIALOG_TAG = 'bright-side-dialog';

const WIDTH = 600;
const HEIGHT = 120;

const STYLE = `
  dialog {${COLORS} }
  .dark dialog {${DARK_COLORS} }
  dialog { box-sizing: border-box; border: 0; padding: 0; margin: auto; width: min(480px, 95vw); max-height: 90dvh;
    overflow: auto; overscroll-behavior: contain; color: var(--primary-text-color);
    background: var(--ha-dialog-surface-background, var(--card-background-color, #fff));
    border-radius: var(--ha-dialog-border-radius, 24px); box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
    font-family: var(--ha-font-family-body, inherit); }
  dialog::backdrop { background: var(--mdc-dialog-scrim-color, rgba(0, 0, 0, 0.5)); }
  .inner { padding: 12px 24px calc(24px + env(safe-area-inset-bottom)); }
  header { display: flex; align-items: center; gap: 8px; min-height: 48px; margin: 0 -12px 4px; }
  h2 { flex: 1; min-width: 0; margin: 0; font-size: 1.35em; font-weight: 500; overflow-wrap: anywhere; outline: none; }
  .close { width: 44px; height: 44px; min-height: 0; padding: 0; border: 0; background: none; color: inherit; flex: none; }
  .close svg { width: 24px; height: 24px; fill: currentColor; display: block; margin: auto; }
  .chart svg { display: block; width: 100%; height: 120px; }
  .chart .ends { display: flex; justify-content: space-between; color: var(--secondary-text-color); font-size: 0.8em;
    margin: 4px 0 8px; font-variant-numeric: tabular-nums; }
  .bar { fill: var(--bs-sun); }
  .bar.ahead { opacity: 0.45; }
  dl { margin: 0; }
  dl div { display: flex; justify-content: space-between; gap: 16px; padding: 11px 0; border-top: 1px solid var(--divider-color); }
  dt { color: var(--secondary-text-color); }
  dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
  .note { margin: 4px 0 8px; color: var(--secondary-text-color); font-size: 0.9em; line-height: 1.45; }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  button { font: inherit; cursor: pointer; color: var(--primary-text-color); min-height: 44px; padding: 0 16px;
    border: 1px solid var(--divider-color); border-radius: 22px; background: none; -webkit-tap-highlight-color: transparent; }
  button:hover { background: color-mix(in srgb, var(--primary-text-color) 8%, transparent); }
  button:active { background: color-mix(in srgb, var(--primary-text-color) 16%, transparent); }
  button:focus-visible { outline: 2px solid var(--primary-text-color); outline-offset: 2px; }
  .close { border-radius: 50%; }
  .sure { border-color: var(--error-color, #db4437); }
  .more { border: 0; text-decoration: underline var(--primary-color); text-underline-offset: 4px; padding: 0 8px; margin: 0 -8px; }
  [hidden] { display: none !important; }

  .bubble dialog { margin: auto auto 0; width: min(520px, 100vw); max-width: 100vw; border-radius: 32px 32px 0 0;
    background: var(--ha-card-background, var(--card-background-color, #fff));
    transition: translate 0.28s cubic-bezier(0.2, 0.8, 0.2, 1), display 0.28s allow-discrete, overlay 0.28s allow-discrete;
    translate: 0 100%; }
  .bubble dialog[open] { translate: 0 0; }
  @starting-style { .bubble dialog[open] { translate: 0 100%; } }
  .bubble header { margin-left: 0; }
  .bubble .close { order: 2; }
  .bubble .buttons button:not(.more) { border: 0; background: color-mix(in srgb, var(--primary-text-color) 10%, transparent); }
  .bubble .buttons button:not(.more):active { background: color-mix(in srgb, var(--primary-text-color) 22%, transparent); }

  /* As the dialogs of Home Assistant do on a phone. */
  @media (max-width: 450px), (max-height: 500px) {
    .home-assistant dialog { width: 100vw; max-width: 100vw; height: 100dvh; max-height: 100dvh; border-radius: 0; }
    .home-assistant .inner { padding-top: calc(4px + env(safe-area-inset-top)); }
  }
  @media (prefers-reduced-motion: reduce) { .bubble dialog { transition: none; } }
`;

const CLOSE = 'M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z';

/** Bars of the day, as made by `barsOf`. */
function chart({ bars, label, ends, tip }) {
  const top = Math.max(...bars.map((b) => b.value ?? 0), 1e-9);
  const width = WIDTH / bars.length;
  const picture = svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': label });
  bars.forEach((bar, i) => {
    if (bar.value === null) return;
    // Darkness is a value too; only a quarter nobody measured stays empty.
    const height = Math.max(2.5, (bar.value / top) * (HEIGHT - 4));
    const rect = svg('rect', {
      class: bar.ahead ? 'bar ahead' : 'bar', x: i * width + width * 0.13, y: HEIGHT - height, width: width * 0.74, height, rx: Math.min(3, width / 4),
    }, svg('title'));
    rect.firstChild.textContent = tip(bar);
    picture.append(rect);
  });
  return [picture, html('div', { className: 'ends' }, ...ends.map((textContent) => html('span', { textContent })))];
}

const Base = globalThis.HTMLElement ?? class {};

/**
 * `showDialog` takes { look, words, model, opener, opened, closed }.
 *
 * A model is what the pop-up shows: { title, chart, rows: [[name, value]],
 * note, buttons: [{ name, text, sure, run }] }. The card calls `update` with a
 * new one whenever a value changes.
 */
export class BrightSideDialog extends Base {
  showDialog(params) {
    if (this._dialog?.open) this.closeDialog();
    this._params = params;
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
    this._dialog?.close();
    params.closed();
    params.opener?.focus?.({ preventScroll: true });
    this.dispatchEvent(new CustomEvent('dialog-closed', { bubbles: true, composed: true, detail: { dialog: DIALOG_TAG } }));
    return true;
  }

  _show() {
    const { words, look, dark, model } = this._params;
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    const close = html('button', { type: 'button', className: 'close', attributes: { 'aria-label': words('close') }, onclick: () => this.closeDialog() },
      svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: CLOSE })));
    const parts = (this._parts = {
      title: html('h2', { id: 'title', tabIndex: -1 }),
      chart: html('div', { className: 'chart' }),
      rows: html('dl'),
      note: html('p', { className: 'note', attributes: { role: 'status' } }),
      buttons: html('div', { className: 'buttons' }),
    });
    const dialog = (this._dialog = html('dialog', { attributes: { 'aria-labelledby': 'title' } },
      html('div', { className: 'inner' },
        html('header', {}, close, parts.title),
        parts.chart, parts.rows, parts.note, parts.buttons)));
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
    root.replaceChildren(html('style', { textContent: STYLE }), html('div', { className: dark ? `${look} dark` : look }, dialog));
    this._buttons = null;
    this.update(model);
    dialog.showModal();
    parts.title.focus();
    this._params.opened(this);
  }

  update(model) {
    if (!this._params) return;
    const { title, chart: drawing, rows, note, buttons } = model;
    const parts = this._parts;
    parts.title.textContent = title;
    parts.chart.hidden = !drawing;
    if (drawing) parts.chart.replaceChildren(...chart(drawing));
    parts.rows.replaceChildren(...rows.map(([name, value]) =>
      html('div', {}, html('dt', { textContent: name }), html('dd', { textContent: value }))));
    parts.note.textContent = note ?? '';
    parts.note.hidden = !note;
    // Kept while they are the same: a button that is rebuilt with every new
    // value loses the focus and the click that is just happening.
    const names = buttons.map((b) => b.name).join();
    if (this._buttons !== names) {
      this._buttons = names;
      parts.buttons.replaceChildren(...buttons.map((b) => this._button(b)));
    }
    parts.buttons.hidden = !buttons.length;
  }

  /** A button; one with `sure` asks before it does anything. */
  _button({ name, text, sure, run }) {
    const button = html('button', { type: 'button', textContent: text, className: name });
    const calm = () => {
      button.textContent = text;
      button.classList.remove('sure');
    };
    button.addEventListener('click', () => {
      if (sure && !button.classList.contains('sure')) {
        button.textContent = sure;
        button.classList.add('sure');
        return;
      }
      calm();
      run();
    });
    button.addEventListener('blur', calm);
    return button;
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
