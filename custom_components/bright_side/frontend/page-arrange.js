// The fifth tab: the editor of the card, for the arrangement of the house
// that the integration stores.

import { EDITOR_TAG } from './bright-side-card-editor.js';
import { FORM_TAG } from './page-form.js';
import { button } from './page-parts.js';
import { html } from './picture.js';

export class ArrangeTab {
  constructor(page) {
    this.page = page;
    const { words } = page;
    this.editor = Object.assign(document.createElement(EDITOR_TAG), {
      plantId: page.insight.plant.entry_id,
      arrangeOnly: true,
      createForm: () => document.createElement(FORM_TAG),
    });
    this.stored = page.insight.plant.arrangement ?? {};
    this.editor.setConfig(this.stored);
    this.editor.hass = page.hass;
    this.editor.addEventListener('config-changed', (event) => {
      // Not for an editor of Home Assistant around this page.
      event.stopPropagation();
      this.draft = event.detail.config;
      this.show('unsaved');
    });
    this.save = button({ text: words('save'), className: 'main', run: () => this.store() });
    this.discard = button({ text: words('discard'), run: () => this.take(this.stored, null) });
    this.note = html('p', { attributes: { role: 'status' } });
    this.root = html('section', { className: 'box arrange' },
      html('p', { textContent: words('arrangeText') }),
      html('div', { className: 'save' }, this.save, this.discard, this.note),
      this.editor);
    this.show(null);
  }

  get changed() {
    return this.draft !== undefined && JSON.stringify(this.draft) !== JSON.stringify(this.stored);
  }

  update() {
    this.editor.hass = this.page.hass;
  }

  show(said, values) {
    const { changed } = this;
    this.save.disabled = this.discard.disabled = !changed;
    this.note.textContent = said === 'unsaved' && !changed ? '' : said ? this.page.words(said, values) : '';
  }

  take(arrangement, said) {
    this.stored = arrangement;
    this.draft = undefined;
    this.editor.setConfig(arrangement);
    this.show(said);
  }

  async store() {
    try {
      const stored = await this.page.hass.callWS({
        type: 'bright_side/arrangement/set', entry_id: this.page.insight.plant.entry_id, arrangement: this.draft,
      });
      this.take(stored, 'saved');
      this.page.card.arrange(stored);
    } catch (error) {
      this.show('notSaved', { value: String(error?.message ?? error) });
    }
  }
}
