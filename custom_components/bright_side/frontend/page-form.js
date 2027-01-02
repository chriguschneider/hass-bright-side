// A form like `ha-form`, made of what every browser has.
//
// Home Assistant loads its own form with the dashboards; on a page that is
// opened directly nobody has loaded it. This one knows what the editor of the
// card asks for: text, numbers, yes or no, and a choice. The name is above the
// field and what is wrong below it.

import { mark } from './icons.js';
import { html } from './picture.js';

export const FORM_TAG = 'bright-side-form';

const STYLE = `
  .field { display: grid; gap: 4px; max-width: 480px; margin: 12px 0; }
  .field > span:first-child { font-weight: 600; }
  .field.check { display: flex; align-items: center; gap: 12px; min-height: 44px; margin: 0; }
  .field.check > span:first-child { order: 1; font-weight: 400; }
  select, input { font: inherit; color: inherit; box-sizing: border-box; width: 100%; min-height: 44px; padding: 0 12px;
    border: 1px solid var(--bs-field); border-radius: 8px; background: var(--card-background-color); }
  input[type='number'] { max-width: 160px; }
  input[type='checkbox'] { flex: none; width: 20px; height: 20px; min-height: 0; margin: 0; accent-color: var(--bs-act); }
  .wrong :is(select, input) { border: 2px solid var(--bs-problem); padding: 0 11px; }
  .wrong-text { display: flex; align-items: center; gap: 8px; font-size: 13px; }
`;

const Base = globalThis.HTMLElement ?? class {};
// Several forms can be in one document.
let count = 0;

export class BrightSideForm extends Base {
  _data = {};
  _fields = new Map();
  computeLabel = (field) => field.name;
  // As of `ha-form`: what to say below the name, and about a mistake the server has found.
  computeHelper = () => undefined;
  computeError = (error) => error;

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
    for (const [name, { input }] of this._fields) {
      const value = data[name];
      if (input.type === 'checkbox') input.checked = Boolean(value);
      // A number that is being typed stays as it is typed.
      else if (this._read(input) !== value) input.value = value ?? '';
    }
  }

  /** What is wrong, by field: { name: text }. What was typed stays. */
  set error(errors) {
    for (const [name, field] of this._fields) this._say(field, errors?.[name] && this.computeError(errors[name]));
  }

  /** Whether every field holds what it may hold; says below each what is wrong, and goes to the first. */
  reportValidity() {
    const wrong = [...this._fields.values()].filter((field) => !this._check(field));
    wrong[0]?.input.focus();
    return !wrong.length;
  }

  _check(field) {
    const right = field.input.checkValidity();
    this._say(field, right ? null : field.input.validationMessage);
    return right;
  }

  _say({ root, input, said }, text) {
    root.classList.toggle('wrong', Boolean(text));
    input.setAttribute('aria-invalid', String(Boolean(text)));
    said.replaceChildren(...(text ? [mark('problem'), html('span', { textContent: text })] : []));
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
      const id = `wrong-${++count}`;
      const help = this.computeHelper(field);
      const input = select
        ? html('select', {}, ...select.options.map(({ value, label }) => html('option', { value, textContent: label })))
        : html('input', { type: boolean ? 'checkbox' : number ? 'number' : 'text' });
      if (number) Object.assign(input, { min: number.min, max: number.max, step: number.step, inputMode: 'decimal' });
      input.required = Boolean(field.required);
      input.setAttribute('aria-describedby', id);
      const said = html('span', { id, className: 'wrong-text', attributes: { role: 'status' } });
      const root = html('label', { className: boolean ? 'field check' : 'field' }, html('span', { textContent: this.computeLabel(field) }),
        help ? html('small', { textContent: help }) : null, input, said);
      const entry = { root, input, said };
      this._fields.set(field.name, entry);
      input.addEventListener(select || boolean ? 'change' : 'input', () => {
        // Somebody is at it: what was wrong is said again when it is done.
        this._say(entry, null);
        if (!field.required && !input.checkValidity()) return;
        const value = { ...this._data, [field.name]: this._read(input) };
        if (value[field.name] === undefined) delete value[field.name];
        this._data = value;
        this.dispatchEvent(new CustomEvent('value-changed', { detail: { value } }));
      });
      input.addEventListener('blur', () => this._check(entry));
      return root;
    }));
    this.data = this._data;
  }
}

if (globalThis.customElements && !globalThis.customElements.get(FORM_TAG)) {
  globalThis.customElements.define(FORM_TAG, BrightSideForm);
}
