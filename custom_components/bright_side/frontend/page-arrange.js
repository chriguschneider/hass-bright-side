// Arranging the house: the editor of the card, for the arrangement that the
// integration stores. It is an area of the last tab.

import { EDITOR_TAG } from './bright-side-card-editor.js';
import { reasonOf } from './changes.js';
import { withoutGone } from './config.js';
import { holdWhile } from './fresh.js';
import { icon, mark } from './icons.js';
import { FORM_TAG } from './page-form.js';
import { button } from './page-parts.js';
import { html } from './picture.js';

// What is not saved yet, by plant: { config, base }, `base` being what was stored
// when it was begun. Home Assistant builds the page anew when somebody comes back
// to it, and the work should still be there.
const drafts = new Map();
holdWhile(() => drafts.size > 0);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Whether the arrangement of a plant was changed and is not saved yet. */
export const isDrafted = (plantId) => drafts.has(plantId);

export class Arrange {
  // The draft that was discarded last, for as long as it can be brought back.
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
    this.plant = page.insight.plant;
    this.stored = this.plant.arrangement ?? {};
    this.tidy();
    this.editor.setConfig(this.draft ?? this.stored);
    this.editor.hass = page.hass;
    this.editor.addEventListener('config-changed', (event) => {
      // Not for an editor of Home Assistant around this page.
      event.stopPropagation();
      this.dropped = null;
      const base = drafts.get(plantId)?.base ?? this.stored;
      drafts.set(plantId, { config: event.detail.config, base });
      this.show('unsaved');
    });
    this.save = button({
      text: words('save'), busy: words('saving'), className: 'main', run: () => this.store(),
      sure: () => this.overtaken && { question: words('replaceAsk'), text: words('replaceThen'), no: words('replaceNo'), yes: words('replaceYes') },
    });
    this.discard = button({ text: words('discard'), run: () => this.drop() });
    this.undo = button({ text: words('undo'), className: 'plain', run: () => this.restore() });
    this.note = html('p', { className: 'note', tabIndex: -1, attributes: { role: 'status' } });
    this.bar = html('div', { className: 'save' }, this.note, this.undo, this.discard, this.save);
    this.root = html('section', { className: 'box arrange' },
      html('p', { className: 'muted', textContent: words('arrangeText') }), this.editor, this.bar);
    this.show(this.changed ? 'unsaved' : null);
  }

  get draft() {
    return drafts.get(this.plantId)?.config;
  }

  get changed() {
    return this.draft !== undefined && !same(this.draft, this.stored);
  }

  /** Whether something else was stored since the draft was begun. */
  get overtaken() {
    return this.changed && !same(drafts.get(this.plantId).base, this.stored);
  }

  /** Take out of the draft what the plant no longer has. Whether there was any. */
  tidy() {
    const draft = drafts.get(this.plantId);
    if (!draft) return false;
    const [config, base] = [draft.config, draft.base].map((a) => withoutGone(a, this.plant));
    drafts.set(this.plantId, { config, base });
    return !same(config, draft.config);
  }

  update() {
    this.editor.hass = this.page.hass;
    const { plant } = this.page.insight;
    if (plant === this.plant) return;
    this.plant = plant;
    const less = this.tidy();
    if (less) this.editor.setConfig(this.draft);
    // Saved in another window: followed, unless something is being changed here.
    const stored = plant.arrangement ?? {};
    if (same(stored, this.stored)) return void (less && this.show('unsaved'));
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
    if (said === 'unsaved') said = !changed ? null : this.overtaken ? 'unsavedOther' : said;
    const text = said ? this.page.words(said, values) : '';
    const sign = { saved: () => icon('ok'), unsavedOther: () => mark('notice'), notSaved: () => mark('problem') }[said];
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
    this.dropped = drafts.get(this.plantId);
    this.take(this.stored, 'discarded');
  }

  restore() {
    drafts.set(this.plantId, this.dropped);
    this.dropped = null;
    this.tidy();
    this.editor.setConfig(this.draft);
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
        if (this.draft) drafts.set(this.plantId, { config: this.draft, base: stored });
        this.show('unsaved');
      }
      this.page.card.arrange(stored);
    } catch (error) {
      this.show('notSaved', { value: reasonOf(error, this.page.words) });
    }
  }
}
