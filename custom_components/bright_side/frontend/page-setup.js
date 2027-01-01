// The last tab: the editor of the card, for the arrangement of the house that
// the integration stores, and the way to everything else that can be set.

import { EDITOR_TAG } from './bright-side-card-editor.js';
import { reasonOf } from './changes.js';
import { holdWhile } from './fresh.js';
import { FORM_TAG } from './page-form.js';
import { box, button, SETTINGS } from './page-parts.js';
import { html } from './picture.js';

// What is not saved yet, by plant. Home Assistant builds the page anew when
// somebody comes back to it, and the work should still be there.
const drafts = new Map();
holdWhile(() => drafts.size > 0);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class SetupTab {
  constructor(page) {
    this.page = page;
    const { words } = page;
    const { entry_id: plantId } = page.insight.plant;
    this.editor = Object.assign(document.createElement(EDITOR_TAG), {
      plantId,
      className: 'page',
      arrangeOnly: true,
      createForm: () => document.createElement(FORM_TAG),
    });
    this.plantId = plantId;
    this.stored = page.insight.plant.arrangement ?? {};
    this.editor.setConfig(this.draft ?? this.stored);
    this.editor.hass = page.hass;
    this.editor.addEventListener('config-changed', (event) => {
      // Not for an editor of Home Assistant around this page.
      event.stopPropagation();
      drafts.set(plantId, event.detail.config);
      this.show('unsaved');
    });
    this.save = button({ text: words('save'), className: 'main', run: () => this.store() });
    this.discard = button({ text: words('discard'), run: () => this.take(this.stored, null) });
    this.note = html('p', { tabIndex: -1, attributes: { role: 'status' } });
    this.bar = html('div', { className: 'save' }, this.note, this.save, this.discard);
    this.root = html('div', { className: 'setup' },
      html('section', { className: 'box arrange' },
        html('h2', { textContent: words('arrangeTitle') }),
        html('p', { className: 'muted', textContent: words('arrangeText') }),
        this.editor,
        this.bar),
      box(words('settings'),
        html('p', { textContent: words('settingsText') }),
        page.go(SETTINGS, words('openSettings'), 'settings')));
    this.show(this.changed ? 'unsaved' : null);
  }

  get draft() {
    return drafts.get(this.plantId);
  }

  get changed() {
    return this.draft !== undefined && !same(this.draft, this.stored);
  }

  update() {
    this.editor.hass = this.page.hass;
    // Saved in another window: followed, unless something is being changed here.
    const stored = this.page.insight.plant.arrangement ?? {};
    if (same(stored, this.stored)) return;
    if (!this.changed) return void this.take(stored, null);
    this.stored = stored;
    this.show('unsaved');
  }

  show(said, values) {
    // Changed back to what is stored: nothing is left to save.
    if (!this.changed) drafts.delete(this.plantId);
    const { changed } = this;
    this.save.hidden = this.discard.hidden = !changed;
    const text = said === 'unsaved' && !changed ? '' : said ? this.page.words(said, values) : '';
    this.note.textContent = text;
    this.bar.classList.toggle('empty', !changed && !text);
  }

  take(arrangement, said) {
    this.stored = arrangement;
    drafts.delete(this.plantId);
    this.editor.setConfig(arrangement);
    // The buttons go away; whoever pressed one with the keyboard stays here.
    const pressed = [this.save, this.discard].includes(this.root.getRootNode().activeElement);
    this.show(said);
    if (pressed) this.note.focus({ preventScroll: true });
  }

  async store() {
    try {
      const stored = await this.page.hass.callWS({
        type: 'bright_side/arrangement/set', entry_id: this.plantId, arrangement: this.draft,
      });
      this.take(stored, 'saved');
      this.page.card.arrange(stored);
    } catch (error) {
      this.show('notSaved', { value: reasonOf(error, this.page.words) });
    }
  }
}
