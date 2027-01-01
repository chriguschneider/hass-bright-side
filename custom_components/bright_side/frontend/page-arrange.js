// Arranging the house: the editor of the card, for the arrangement that the
// integration stores. It is an area of the last tab.

import { EDITOR_TAG } from './bright-side-card-editor.js';
import { reasonOf } from './changes.js';
import { holdWhile } from './fresh.js';
import { icon, mark } from './icons.js';
import { FORM_TAG } from './page-form.js';
import { button } from './page-parts.js';
import { html } from './picture.js';

// What is not saved yet, by plant. Home Assistant builds the page anew when
// somebody comes back to it, and the work should still be there.
const drafts = new Map();
holdWhile(() => drafts.size > 0);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Whether the arrangement of a plant was changed and is not saved yet. */
export const isDrafted = (plantId) => drafts.has(plantId);

export class Arrange {
  // What was discarded last, for as long as it can be brought back.
  dropped = null;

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
      this.dropped = null;
      drafts.set(plantId, event.detail.config);
      this.show('unsaved');
    });
    this.save = button({ text: words('save'), busy: words('saving'), className: 'main', run: () => this.store() });
    this.discard = button({ text: words('discard'), run: () => this.drop() });
    this.undo = button({ text: words('undo'), className: 'plain', run: () => this.restore() });
    this.note = html('p', { className: 'note', tabIndex: -1, attributes: { role: 'status' } });
    this.bar = html('div', { className: 'save' }, this.note, this.undo, this.discard, this.save);
    this.root = html('section', { className: 'box arrange' },
      html('p', { className: 'muted', textContent: words('arrangeText') }), this.editor, this.bar);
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
    this.dropped = null;
    if (!this.changed) return void this.take(stored, null);
    this.stored = stored;
    this.show('unsaved');
  }

  /** `said` is the key of what there is to say about it. */
  show(said, values) {
    // Changed back to what is stored: nothing is left to save.
    if (!this.changed) drafts.delete(this.plantId);
    const { changed } = this;
    this.save.hidden = this.discard.hidden = !changed;
    this.undo.hidden = !this.dropped;
    const text = said === 'unsaved' && !changed ? '' : said ? this.page.words(said, values) : '';
    const sign = { saved: () => icon('ok'), notSaved: () => mark('problem') }[said];
    this.note.replaceChildren(...(text ? [...(sign ? [sign()] : []), html('span', { textContent: text })] : []));
    this.bar.classList.toggle('nothing', !changed && !text);
  }

  take(arrangement, said) {
    this.stored = arrangement;
    drafts.delete(this.plantId);
    this.editor.setConfig(arrangement);
    // The buttons go away; whoever pressed one with the keyboard stays here.
    const pressed = [this.save, this.discard].includes(this.root.getRootNode().activeElement);
    this.show(said);
    if (pressed) (this.dropped ? this.undo : this.note).focus({ preventScroll: true });
  }

  drop() {
    this.dropped = this.draft;
    this.take(this.stored, 'discarded');
  }

  restore() {
    const draft = this.dropped;
    this.dropped = null;
    drafts.set(this.plantId, draft);
    this.editor.setConfig(draft);
    this.show('unsaved');
    this.save.focus({ preventScroll: true });
  }

  async store() {
    const sent = this.draft;
    try {
      const stored = await this.page.hass.callWS({
        type: 'bright_side/arrangement/set', entry_id: this.plantId, arrangement: sent,
      });
      if (same(this.draft, sent)) this.take(stored, 'saved');
      else {
        // Somebody went on while it was being saved.
        this.stored = stored;
        this.show('unsaved');
      }
      this.page.card.arrange(stored);
    } catch (error) {
      this.show('notSaved', { value: reasonOf(error, this.page.words) });
    }
  }
}
