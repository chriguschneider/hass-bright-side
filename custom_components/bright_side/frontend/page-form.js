// A form like `ha-form`, made of what every browser has.
//
// Home Assistant loads its own form with the dashboards; on a page that is
// opened directly nobody has loaded it. This one knows what the editor of the
// card asks for: text, numbers, yes or no, and a choice.

import { html } from './picture.js';

export const FORM_TAG = 'bright-side-form';

const STYLE = `
  label { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; min-height: 44px; margin: 8px 0; }
  label span { color: var(--secondary-text-color); }
  select, input { font: inherit; color: inherit; box-sizing: border-box; max-width: 100%; border: 1px solid var(--divider-color); border-radius: 22px;
    background: var(--card-background-color); }
  select, input:not([type='checkbox']) { min-height: 44px; padding: 0 16px; }
  input[type='number'] { width: 7em; }
  input[type='checkbox'] { width: 20px; height: 20px; accent-color: var(--bs-panel); }
  :is(select, input):focus-visible { outline: 2px solid var(--primary-text-color); outline-offset: 2px; }
`;

const Base = globalThis.HTMLElement ?? class {};

export class BrightSideForm extends Base {
  _data = {};
  _fields = new Map();
  computeLabel = (field) => field.name;

  set hass(_) {}

  set schema(schema) {
    this._schema = schema;
    if (this.isConnected) this._build();
  }

  // The names of the fields are set after the schema.
  connectedCallback() {
    if (!this._fields.size) this._build();
  }

  set data(data) {
    this._data = data;
    for (const [name, input] of this._fields) {
      const value = data[name];
      if (input.type === 'checkbox') input.checked = Boolean(value);
      // A number that is being typed stays as it is typed.
      else if (this._read(input) !== value) input.value = value ?? '';
    }
  }

  /** Whether every field holds what it may hold; says so at the first that does not. */
  reportValidity() {
    return [...this._fields.values()].every((input) => input.reportValidity());
  }

  _read(input) {
    if (input.type === 'checkbox') return input.checked;
    if (input.value === '') return undefined;
    return input.type === 'number' ? Number(input.value) : input.value;
  }

  _build() {
    this._fields.clear();
    this.replaceChildren(html('style', { textContent: `${FORM_TAG} { display: block; ${STYLE} }` }), ...this._schema.map((field) => {
      const { boolean, number, select } = field.selector;
      const input = select
        ? html('select', {}, ...select.options.map(({ value, label }) => html('option', { value, textContent: label })))
        : html('input', { type: boolean ? 'checkbox' : number ? 'number' : 'text' });
      if (number) Object.assign(input, { min: number.min, max: number.max, step: number.step, inputMode: 'decimal' });
      this._fields.set(field.name, input);
      input.addEventListener(select || boolean ? 'change' : 'input', () => {
        if (!input.checkValidity()) return;
        const value = { ...this._data, [field.name]: this._read(input) };
        if (value[field.name] === undefined) delete value[field.name];
        this._data = value;
        this.dispatchEvent(new CustomEvent('value-changed', { detail: { value } }));
      });
      return html('label', { className: boolean ? 'check' : '' }, html('span', { textContent: this.computeLabel(field) }), input);
    }));
    this.data = this._data;
  }
}

if (globalThis.customElements && !globalThis.customElements.get(FORM_TAG)) {
  globalThis.customElements.define(FORM_TAG, BrightSideForm);
}
