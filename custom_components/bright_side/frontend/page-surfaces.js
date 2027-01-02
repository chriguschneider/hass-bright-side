// The roofs with their panels and the facades, in the setup: a list of them, and
// one of them with a row per setting.
//
// Everything is checked and stored by the dialogs of Home Assistant (facades.js,
// flow.js), for administrators only. What is set is taken from the plant the
// card reads. What was learned belongs to a panel and not to its sensor; where
// saving would lose it, a question says so first.

import { tellChanged, reasonOf } from './changes.js';
import { settingsOf, withSurface } from './config.js';
import { ask as read, within } from './day.js';
import { nameFor, plantWhen, readSurface, removePart, saveFacade, saveSurface } from './facades.js';
import { languageOf } from './format.js';
import { icon } from './icons.js';
import { ask } from './look.js';
import { isDrafted } from './page-arrange.js';
import { FORM_TAG } from './page-form.js';
import { STEPS } from './page-steps.js';
import { named, OWN } from './page-inputs.js';
import { arrow, box, button, failure, form, keep, lines, onEnter, opens, outcome, shapes, toggle } from './page-parts.js';
import { html } from './picture.js';
import { textFor } from './text.js';

/** What stands in an address before the ID of one of them. */
export const KINDS = ['roof', 'facade'];

const SAVE = { roof: saveSurface, facade: saveFacade };
const LIST = { roof: 'surfaces', facade: 'facades' };
// The answer of the dialog for a sensor that replaces none.
const NEW_PANEL = 'new';
// From this many sensors on there is a field to search them.
const MANY = 8;
// How many panels a question names; more are counted.
const FEW = 4;

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isClose = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
const partOf = (values, names) => Object.fromEntries(names.map((name) => [name, values[name]]));

/** What the learned shade of a surface rests on (`learned_with` in engine/plant.py), of what is chosen here. */
const restsOn = ({ panel_entities: panels = [], peak_power: peak }) => ({ each: peak / (panels.length || 1), single: panels.length > 0 });

/** Text fields and numbers of one of them, with what is wrong below each. */
class Fields {
  constructor(page, names, values, changed = () => {}) {
    const { words } = page;
    const angle = (max) => ({ number: { min: 0, max, step: 'any', mode: 'box' } });
    const kinds = { name: { text: {} }, azimuth: angle(360), tilt: angle(90), peak_power: { number: { min: 1, max: 1_000_000, step: 'any', mode: 'box' } } };
    const labels = { name: 'planeName', azimuth: 'planeAzimuth', tilt: 'planeTilt', peak_power: 'planePeak' };
    const helps = { azimuth: 'planeAzimuthHelp', tilt: 'planeTiltHelp', peak_power: 'planePeakHelp' };
    this.names = names;
    this.values = { ...values };
    this.root = document.createElement(FORM_TAG);
    this.root.computeLabel = ({ name }) => words(labels[name]);
    this.root.computeHelper = ({ name }) => (helps[name] ? words(helps[name]) : undefined);
    this.root.schema = names.map((name) => ({ name, required: true, selector: kinds[name] }));
    this.root.data = this.values;
    this.root.addEventListener('value-changed', ({ detail: { value } }) => {
      const before = this.values;
      this.values = value;
      changed(names.find((name) => before[name] !== value[name]));
    });
  }

  set(values) {
    this.values = { ...this.values, ...values };
    this.root.data = this.values;
  }

  /** Whether all of them can be sent; says below each what is missing. */
  check() {
    if (typeof this.values.name === 'string') this.set({ name: this.values.name.trim() });
    return this.root.reportValidity?.() ?? this.names.every((name) => this.values[name] !== undefined && this.values[name] !== '');
  }

  say(wrong = {}) {
    this.root.error = wrong;
  }
}

/**
 * The sensors of a roof and its rated power. They belong together: the power is
 * divided by the number of panels, so with one more or less it follows, and what
 * the other panels learned stays true.
 */
class Sensors {
  // Where an error can be said; that of the whole form is about the sensors.
  names = ['panel_entities', 'power_entity', 'peak_power', 'base'];

  /** `given` is what is set; `panels` are those of the roof, `taken` the sensors of the other ones. */
  constructor(page, given, { panels = [], taken = new Set() } = {}) {
    this.page = page;
    this.given = { panel_entities: [], ...given };
    this.panels = panels;
    this.chosen = new Set(this.given.panel_entities);
    this.follows = this.chosen.size > 0;
    const { words, hass } = page;
    const sensors = Object.values(hass.states).filter((s) =>
      s.entity_id.startsWith('sensor.') && s.attributes.device_class === 'power' && hass.entities?.[s.entity_id]?.platform !== OWN && !taken.has(s.entity_id));
    const names = named(sensors);
    const known = new Map(names);
    // Those of the roof first, in the order of its panels; also one Home Assistant does not have any more.
    this.options = [...[...this.chosen].map((id) => [id, known.get(id) ?? id]), ...names.filter(([id]) => !this.chosen.has(id))];

    this.list = html('div', { className: 'sensors' }, ...this.options.map(([id, name]) => this.row(id, name)));
    this.search = html('input', { type: 'search', placeholder: words('sensorSearch'), attributes: { 'aria-label': words('sensorSearch') } });
    this.search.hidden = this.options.length <= MANY;
    this.search.addEventListener('input', () => this.find(this.search.value));
    this.none = html('p', { className: 'small muted', textContent: words('sensorNone') });
    this.none.hidden = this.options.length > 0;
    this.count = html('p', { className: 'small', attributes: { role: 'status' } });
    this.note = html('p', { className: 'answer', attributes: { role: 'status' } });
    const option = ([value, textContent]) => html('option', { value, textContent });
    this.whole = html('select', { attributes: { 'aria-label': words('wholeSensor') } });
    const whole = this.given.power_entity;
    this.whole.append(...[['', words('notChosen')], ...(whole && !known.has(whole) ? [[whole, whole]] : []), ...names].map(option));
    this.whole.value = whole ?? '';
    this.each = html('p', { className: 'small muted' });
    this.peak = new Fields(page, ['peak_power'], { peak_power: this.shown(this.given.peak_power) }, () => {
      this.follows = false;
      this.tell();
    });
    this.root = html('div', { className: 'plane-sensors' },
      html('fieldset', {}, html('legend', { textContent: words('panelSensors') }), html('p', { className: 'small muted', textContent: words('panelSensorsHelp') }),
        this.search, this.none, this.list, this.count, this.note),
      html('div', { className: 'setting' }, lines(words('wholeSensor'), words('wholeSensorHelp')), this.whole),
      this.peak.root, this.each);
    this.tell();
  }

  /** Nobody types the digits that a power divided by its panels can have. */
  shown(peak) {
    return Number.isFinite(peak) ? Math.round(peak) : undefined;
  }

  labelOf(id) {
    return this.panels.find((p) => p.power === id)?.label;
  }

  row(id, name) {
    const { words, hass, number } = this.page;
    const box = html('input', { type: 'checkbox', checked: this.chosen.has(id) });
    box.dataset.sensor = id;
    const { state, attributes = {} } = hass.states[id] ?? {};
    const value = Number.parseFloat(state);
    const now = Number.isFinite(value) ? words('sensorNow', { value: number(value), unit: attributes.unit_of_measurement ?? '' }) : words('sensorSilent');
    const label = this.labelOf(id);
    box.addEventListener('change', () => {
      if (box.checked) this.chosen.add(id);
      else this.chosen.delete(id);
      this.note.replaceChildren();
      if (this.follows && this.chosen.size) this.peak.set({ peak_power: this.shown(this.scaled) });
      this.tell();
    });
    const row = html('label', { className: 'row' }, box, lines(name, label ? words('sensorOf', { panel: label, now }) : now));
    row.dataset.words = `${name} ${id}`.toLowerCase();
    return row;
  }

  find(text) {
    const wanted = text.toLowerCase().split(/\s+/).filter(Boolean);
    for (const row of this.list.children) row.hidden = !wanted.every((word) => row.dataset.words.includes(word));
  }

  /** The power with as many panels as are chosen now, each as strong as it was. */
  get scaled() {
    const { panel_entities: before, peak_power: peak } = this.given;
    return this.chosen.size === before.length ? peak : Number(((peak / before.length) * this.chosen.size).toPrecision(12));
  }

  tell() {
    const { words, number } = this.page;
    const { size } = this.chosen;
    this.count.textContent = size ? words(size === 1 ? 'sensorChosen' : 'sensorsChosen', { count: size }) : '';
    const peak = this.peak.values.peak_power;
    this.each.textContent = size && peak ? [words('eachPanel', { value: number(peak / size) }), ...(this.follows ? [words('peakFollows')] : [])].join(' ') : '';
  }

  /** As the dialog takes them: the panels in the order they had, the new ones behind. */
  get values() {
    const { panel_entities: before, peak_power: was } = this.given;
    const panels = [...before.filter((id) => this.chosen.has(id)), ...this.options.map(([id]) => id).filter((id) => this.chosen.has(id) && !before.includes(id))];
    const typed = this.peak.values.peak_power;
    const exact = this.follows && this.chosen.size ? this.scaled : was;
    return { panel_entities: panels, power_entity: this.whole.value || undefined, peak_power: typed === this.shown(exact) ? exact : typed };
  }

  check() {
    return this.peak.check();
  }

  say(wrong = {}) {
    this.peak.say(wrong);
    const text = wrong.panel_entities ?? wrong.power_entity ?? wrong.base;
    this.note.replaceChildren(...outcome(text && { ok: false, text }));
    if (text) this.note.scrollIntoView({ block: 'nearest' });
  }
}

export class SurfacesArea {
  // The newest plant this window knows: that of the card, or what was read after a change.
  plant = null;
  seen = null;
  // What is open, and what came of the last thing that was done to it.
  key = undefined;
  view = null;
  said = null;

  constructor(page) {
    this.page = page;
    this.root = html('div', { className: 'stack' });
  }

  get thing() {
    const [kind, id] = this.page.thing?.split('/') ?? [];
    return kind ? { kind, id } : null;
  }

  find({ kind, id }) {
    return this.plant[LIST[kind]]?.find((item) => item.id === id);
  }

  addressOf(thing) {
    const { step, plantId } = this.page;
    return this.page.address('setup', plantId, step ? `start/${step}` : 'surfaces', thing);
  }

  /** The title of what is open below the area, null for the list. */
  get title() {
    const { thing } = this;
    if (!thing) return null;
    if (thing.id === 'new') return this.page.words(thing.kind === 'roof' ? 'addRoof' : 'addWall');
    return this.find(thing)?.name ?? '';
  }

  leave() {
    this.key = undefined;
    this.said = null;
  }

  /** Called before the title is asked for: what is open may be gone. */
  follow() {
    const { plant } = this.page;
    if (plant === this.seen) return;
    this.seen = this.plant = plant;
  }

  update() {
    this.follow();
    const { page, thing } = this;
    // Somebody took it out, here or elsewhere; a bookmark can be older too.
    if (thing && thing.id !== 'new' && !this.find(thing)) return void page.leaveFor(this.addressOf(null));
    const key = `${page.step ?? ''} ${page.thing ?? ''}`;
    if (key !== this.key) {
      this.key = key;
      // A step shows only its own part of the list.
      const shows = STEPS[page.step]?.shows;
      this.view = !thing ? (shows === 'panels' ? this.panelsView() : this.listView(shows))
        : thing.id === 'new' ? this.newView(thing.kind) : this.thingView(thing);
      this.root.replaceChildren(...this.view.boxes);
      this.said = null;
    }
    this.view.fill?.();
  }

  angles({ azimuth, tilt }) {
    const { words, number } = this.page;
    return words('angles', { azimuth: number(azimuth), tilt: number(tilt) });
  }

  panelsOf({ panels }) {
    const { words } = this.page;
    return panels.length ? words(panels.length === 1 ? 'countPanel' : 'countPanels', { count: panels.length }) : words('onePower');
  }

  // --- The list ---------------------------------------------------------------

  listView(only) {
    const { words, go } = this.page;
    const group = (kind, { title, text, none, add, symbol, says }) => {
      const list = html('div', { className: 'things' });
      const more = go(this.addressOf(`${kind}/new`), '', `${kind}/new`, 'button plain');
      more.append(icon('plus'), html('span', { textContent: words(add) }));
      const root = box(words(title), html('p', { className: 'small muted', textContent: words(text) }), list, more);
      const fill = () => {
        const items = (this.plant[LIST[kind]] ?? []).map((item) => [item.id, item.name, says(item)]);
        keep(list, items, () => (!items.length ? [html('p', { textContent: words(none) })] : items.map(([id, name, said]) => {
          const row = go(this.addressOf(`${kind}/${id}`), '', `${kind}/${id}`, 'row');
          row.append(html('i', { className: 'round' }, icon(symbol)), lines(name, said), arrow());
          return row;
        })));
      };
      return { root, fill };
    };
    const roofs = group('roof', {
      title: 'roofs', text: 'roofsText', none: 'roofsNone', add: 'addRoof', symbol: 'panels', says: (s) => `${this.panelsOf(s)}, ${this.angles(s)}`,
    });
    const walls = group('facade', { title: 'walls', text: 'wallsText', none: 'wallsNone', add: 'addWall', symbol: 'weather', says: (f) => this.angles(f) });
    const note = html('p', { className: 'answer', attributes: { role: 'status' } }, ...outcome(this.said));
    const shown = [['roof', roofs], ['facade', walls]].filter(([kind]) => !only || kind === only).map(([, view]) => view);
    return {
      boxes: [note, ...shown.map((view) => view.root)],
      fill: () => shown.forEach((view) => view.fill()),
    };
  }

  /** The roofs with what their panels are: a row each, which chooses their sensors. */
  panelsView() {
    const { words, number } = this.page;
    const list = html('section', { className: 'box areas settings' });
    const rows = new Map();
    return {
      boxes: [list],
      fill: () => {
        const { surfaces } = this.plant;
        keep(list, surfaces.map((s) => [s.id, s.name]), () => {
          rows.clear();
          return surfaces.map(({ id, name }) => {
            const row = opens({ title: name, focus: id, run: () => this.changePanels({ kind: 'roof', id }, row) });
            rows.set(id, row);
            return row.root;
          });
        });
        for (const s of surfaces) rows.get(s.id)?.fill(words('ratedAt', { panels: this.panelsOf(s), value: number(Math.round(s.peak_power)) }));
      },
    };
  }

  // --- One of them ------------------------------------------------------------

  thingView(thing) {
    const { page } = this;
    const { words, number } = page;
    const { kind, id } = thing;
    const roof = kind === 'roof';
    const note = html('p', { className: 'answer', attributes: { role: 'status' } }, ...outcome(this.said));
    const name = opens({ title: words('planeName'), focus: 'name', run: () => this.change(thing, name, { title: words('planeName'), names: ['name'] }) });
    const angles = opens({
      title: words('planeAngles'), focus: 'angles',
      run: () => this.change(thing, angles, { title: words('planeAngles'), names: ['azimuth', 'tilt'], sure: roof ? (item) => this.anew(item, 'anewAngles') : undefined }),
    });
    const panels = roof ? opens({ title: words('planePanels'), focus: 'panels', run: () => this.changePanels(thing, panels) }) : null;
    const mirror = html('div');
    const remove = button({
      text: words(roof ? 'removeRoof' : 'removeWall'), busy: words('removing'),
      sure: () => this.parting(kind, this.find(thing)), run: () => this.remove(thing, left),
    });
    const left = html('p', { className: 'answer', attributes: { role: 'status' } });
    const settings = html('section', { className: 'box areas settings' }, name.root, angles.root, panels?.root, mirror);
    return {
      boxes: [note, settings, html('div', {}, remove, left)],
      fill: () => {
        const item = this.find(thing);
        name.fill(item.name);
        angles.fill(this.angles(item));
        if (!roof) return;
        panels.fill(words('ratedAt', { panels: this.panelsOf(item), value: number(Math.round(item.peak_power)) }));
        this.fillMirror(mirror, id);
      },
    };
  }

  /** Whether the panels are counted from the right; that belongs to the arrangement of the house. */
  fillMirror(host, id) {
    const { page, plant } = this;
    const { words } = page;
    const item = this.find({ kind: 'roof', id });
    const draft = isDrafted(plant.entry_id);
    const on = Boolean(settingsOf(plant.arrangement ?? {}, item).mirror);
    keep(host, [item.panels.length > 1, draft], () => {
      this.mirror = null;
      if (item.panels.length < 2) return [];
      if (draft) {
        // Saving that arrangement later would undo what is changed here.
        const row = page.go(page.address('setup', page.plantId, page.step ? 'start/house' : 'arrange'), '', 'mirror', 'row');
        row.append(lines(words('mirrored'), words('mirroredDraft')), arrow());
        return [row];
      }
      this.mirror = toggle({
        title: words('mirrored'), text: words('mirroredText'), on, run: (to) => this.turn(id, to), done: () => words('saved'),
        failed: (error) => (error.overtaken ? error.message : words('notSaved', { value: error.message })),
      });
      return [this.mirror];
    });
    this.mirror?.set(on);
  }

  async turn(id, mirror) {
    const { hass, words, card } = this.page;
    const { entry_id: plantId } = this.plant;
    try {
      // On what is stored now: somebody may have arranged the house meanwhile.
      const plant = await within(read(hass, 'layout', plantId));
      const surface = plant.surfaces.find((s) => s.id === id);
      const now = plant.arrangement ?? {};
      if (!surface || Boolean(settingsOf(now, surface).mirror) === mirror) {
        tellChanged();
        throw Object.assign(new Error(words('overtaken')), { overtaken: true });
      }
      const arrangement = withSurface(now, surface, { mirror });
      const stored = await hass.callWS({ type: 'bright_side/arrangement/set', entry_id: plantId, arrangement });
      this.plant = { ...this.plant, arrangement: stored };
      card.arrange(stored);
    } catch (error) {
      if (error.overtaken) throw error;
      throw new Error(reasonOf(error, words));
    }
  }

  /** What to write below a dialog that was not stored: nothing where it stands at its field. */
  reason(error, fields) {
    const { words } = this.page;
    if (error.overtaken) return error.message;
    const wrong = error.fields ?? {};
    fields.forEach((f) => f.say(wrong));
    const all = Object.keys(wrong);
    if (all.length && all.every((name) => fields.some((f) => f.names.includes(name)))) return '';
    return words('notSaved', { value: error.message });
  }

  /** Change `names` of one of them in a dialog; `sure(item)` is a question for what saving would lose. */
  async change(thing, row, { title, names, sure }) {
    const { page } = this;
    const { words } = page;
    row.tell(null);
    let was = partOf(this.find(thing), names);
    const fields = new Fields(page, names, was);
    const stored = await form(row.root.children[0], {
      title, content: fields.root, no: words('cancel'), yes: words('save'), busy: words('saving'),
      failed: (error) => this.reason(error, [fields]),
      run: async (from) => {
        if (!fields.check()) return false;
        const values = partOf(fields.values, names);
        if (same(values, was)) return true;
        const question = sure?.(this.find(thing));
        if (question && !(await ask(from, question))) return false;
        try {
          return await this.store(thing, values, { was });
        } catch (error) {
          // It is shown what is set now, to be changed again.
          const now = error.overtaken && (await this.again(thing));
          if (now) fields.set((was = partOf(now, names)));
          throw error;
        }
      },
    });
    if (stored) this.tell(row);
  }

  tell(row) {
    row.tell({ ok: true, text: this.page.words(this.slow ? 'savedSlow' : 'saved') });
  }

  /** One of them as it is set now, after somebody else changed it. */
  async again(thing) {
    tellChanged();
    try {
      this.plant = await within(read(this.page.hass, 'layout', this.plant.entry_id));
    } catch {
      // The dialog says already that it was not stored.
    }
    return this.find(thing);
  }

  /** Store it and wait for the plant that has it: the integration starts anew with every change. */
  async store({ kind, id }, values, more) {
    const { hass, words } = this.page;
    const { entry_id: plantId } = this.plant;
    const isNew = id === 'new';
    const known = new Set(this.plant[LIST[kind]].map((item) => item.id));
    if (!(await SAVE[kind](hass, plantId, values, isNew ? undefined : id, words, more))) return false;
    const { panel_entities: panels, power_entity: _, ...plain } = values;
    const isIt = (item) => (isNew ? !known.has(item.id) : item.id === id) && Object.entries(plain).every(([name, value]) => item[name] === value)
      && (!panels || same(item.panels.map((p) => p.power), panels));
    this.settle(await plantWhen(hass, plantId, (plant) => plant[LIST[kind]].some(isIt)));
    return isNew ? this.plant[LIST[kind]].find(isIt) ?? true : true;
  }

  /** `plant` is null when it took too long; then everybody reads it again when it is there. */
  settle(plant) {
    this.slow = !plant;
    if (plant) this.plant = plant;
    tellChanged();
    if (plant) this.page.update();
  }

  // --- What is lost -----------------------------------------------------------

  anew({ name }, text) {
    const { words } = this.page;
    return { question: words('anewAsk', { name }), text: words(text), no: words('cancel'), yes: words('anewYes') };
  }

  /** The question before a roof or a facade is taken out. */
  parting(kind, { name, panels }) {
    const { words } = this.page;
    return {
      question: words('removeAsk', { name }), text: words(kind === 'facade' ? 'removeWallThen' : panels.length ? 'removeRoofThen' : 'removeWholeThen', { count: panels?.length }),
      no: words('keepIt'), yes: words(kind === 'facade' ? 'removeWall' : 'removeRoof'),
    };
  }

  /** What is lost when `values` are stored in place of `was`, as a question, or null. `gone` are the sensors nothing replaces. */
  losing(item, was, values, gone) {
    const { words } = this.page;
    const [before, after] = [was, values].map(restsOn);
    // The whole roof was one panel, which is no more.
    if (!before.single && after.single) {
      return { question: words('splitAsk', { name: item.name }), text: words('splitText'), no: words('cancel'), yes: words('anewYes') };
    }
    const anew = !isClose(before.each, after.each);
    if (!gone.length) return anew ? this.anew(item, 'anewPower') : null;
    const names = gone.map((id) => item.panels.find((p) => p.power === id)?.label ?? id);
    const panels = names.length > FEW ? words('countPanels', { count: names.length }) : words(names.length === 1 ? 'panelNamed' : 'panelsNamed', { names: names.join(', ') });
    return {
      question: words('outAsk', { panels }), text: [words('outText'), ...(anew && after.single ? [words('outAnew')] : [])].join(' '),
      no: words('cancel'), yes: words('outYes'),
    };
  }

  // --- The panels of a roof ---------------------------------------------------

  /** The sensors the other roofs have: each belongs to one. */
  takenBut(id) {
    return new Set(this.plant.surfaces.filter((s) => s.id !== id).flatMap((s) => s.panels.map((p) => p.power)));
  }

  async changePanels(thing, row) {
    const { page } = this;
    const { words, hass } = page;
    row.tell(null);
    const content = html('div', {}, shapes(words, ['100%', '44px'], ['100%', '120px']));
    let given = null;
    let sensors = null;
    const load = async () => {
      given = null;
      try {
        given = await within(readSurface(hass, this.plant.entry_id, thing.id, words));
        sensors = new Sensors(page, given, { panels: this.find(thing).panels, taken: this.takenBut(thing.id) });
        content.replaceChildren(sensors.root);
      } catch (error) {
        content.replaceChildren(failure(words, { what: words('optionsUnread'), why: error.message, retry: load }));
      }
    };
    load();
    const stored = await form(row.root.children[0], {
      title: words('planePanels'), content, no: words('cancel'), yes: words('save'), busy: words('saving'),
      failed: (error) => this.reason(error, sensors ? [sensors] : []),
      run: async (from) => {
        if (!given || !sensors.check()) return false;
        sensors.say();
        const names = ['panel_entities', 'power_entity', 'peak_power'];
        const was = partOf({ panel_entities: [], ...given }, names);
        const { values } = sensors;
        if (same(values, was)) return true;
        const item = this.find(thing);
        const added = values.panel_entities.filter((id) => !was.panel_entities.includes(id));
        const gone = was.panel_entities.filter((id) => !values.panel_entities.includes(id));
        const asks = added.length > 0 && gone.length > 0;
        if (!asks) {
          const question = this.losing(item, was, values, gone);
          if (question && !(await ask(from, question))) return false;
        }
        let answers = {};
        const later = async (step, wrong) => {
          answers = await this.replaced(from, item, step, answers, wrong);
          if (!answers) return null;
          const taken = Object.values(answers);
          const question = this.losing(item, was, values, gone.filter((id) => !taken.includes(id)));
          if (question && !(await ask(from, question))) return null;
          // The questions took their time, and the dialog of Home Assistant does not look again.
          const now = await readSurface(hass, this.plant.entry_id, thing.id, words);
          if (!same(now, given)) throw Object.assign(new Error(words('overtaken')), { overtaken: true });
          return answers;
        };
        try {
          return await this.store(thing, values, { was, later, patient: true });
        } catch (error) {
          if (error.overtaken && (await this.again(thing))) await load();
          throw error;
        }
      },
    });
    if (stored) this.tell(row);
  }

  /**
   * Ask for every new sensor whether it replaces one that was taken out, with
   * the choices of the dialog. Nothing is chosen beforehand: with the wrong
   * answer a panel loses what it learned. Resolves to the answers, or null.
   */
  async replaced(opener, item, { data_schema: fields }, before, wrong) {
    const { words, hass } = this.page;
    const nameOf = (id) => hass.states[id]?.attributes.friendly_name ?? id;
    const old = (id) => words('sensorReplaces', { panel: item.panels.find((p) => p.power === id)?.label ?? id, name: nameOf(id) });
    const note = html('p', { className: 'answer', attributes: { role: 'status' } });
    const say = (text) => note.replaceChildren(...outcome(text && { ok: false, text }));
    const lists = fields.map(({ name, selector }) => {
      const options = selector.select.options.map((o) => o.value ?? o).map((id) => [id, id === NEW_PANEL ? words('sensorIsNew') : old(id)]);
      const list = html('select', { attributes: { 'aria-label': nameOf(name) } },
        ...[['', words('pleaseChoose')], ...options].map(([value, textContent]) => html('option', { value, textContent })));
      list.value = before[name] ?? '';
      list.addEventListener('change', () => say(null));
      return [name, list];
    });
    say(wrong?.message);
    const content = html('div', { className: 'replaces' }, html('p', { textContent: words('replacesText') }),
      ...lists.map(([name, list]) => html('div', { className: 'setting' }, lines(nameOf(name)), list)), note);
    const answered = await form(opener, {
      title: words('replacesAsk'), content, no: words('cancel'), yes: words('goOn'), busy: words('goOn'), failed: (error) => error.message,
      run: async () => {
        const open = lists.find(([, list]) => !list.value);
        if (!open) return true;
        say(words('replacesOpen'));
        open[1].focus();
        return false;
      },
    });
    return answered ? Object.fromEntries(lists.map(([name, list]) => [name, list.value])) : null;
  }

  // --- New, and gone ----------------------------------------------------------

  newView(kind) {
    const { page } = this;
    const { words, hass } = page;
    const roof = kind === 'roof';
    const names = textFor(languageOf(hass));
    // A facade is named after its direction, until somebody names it.
    let suggested = '';
    const plain = new Fields(page, ['name', 'azimuth', 'tilt'], roof ? {} : { tilt: 90 }, (changed) => {
      const { name = '', azimuth } = plain.values;
      if (roof || changed !== 'azimuth' || name !== suggested || !Number.isFinite(azimuth)) return;
      suggested = nameFor(azimuth, this.plant.facades ?? [], names);
      plain.set({ name: suggested });
    });
    const sensors = roof ? new Sensors(page, {}, { taken: this.takenBut(null) }) : null;
    const note = html('p', { className: 'answer', attributes: { role: 'status' } });
    const add = button({
      text: words('save'), busy: words('saving'), className: 'main',
      run: async () => {
        note.replaceChildren();
        // Both, so that all that is missing is said at once.
        if (![sensors?.check() ?? true, plain.check()].every(Boolean)) return;
        sensors?.say();
        try {
          const found = await this.store({ kind, id: 'new' }, { ...partOf(plain.values, plain.names), ...sensors?.values }, {});
          this.said = { ok: true, text: words(this.slow ? 'savedSlow' : 'added') };
          page.leaveFor(this.addressOf(found.id ? `${kind}/${found.id}` : null));
        } catch (error) {
          note.replaceChildren(...outcome({ ok: false, text: this.reason(error, [plain, sensors].filter(Boolean)) }));
        }
      },
    });
    const content = html('div', {}, plain.root, sensors?.root);
    onEnter(content, add);
    const cancel = page.go(this.addressOf(null), words('cancel'), 'cancel', 'button');
    return {
      boxes: [html('section', { className: 'box' }, html('p', { className: 'muted', textContent: words(roof ? 'roofsText' : 'wallsText') }), content, note,
        html('div', { className: 'buttons' }, cancel, add))],
    };
  }

  async remove(thing, note) {
    const { page } = this;
    const { words, hass } = page;
    const { entry_id: plantId } = this.plant;
    const item = this.find(thing);
    const list = LIST[thing.kind];
    note.replaceChildren();
    try {
      // Not with more in it than the question said.
      const now = (await within(read(hass, 'layout', plantId)))[list].find((other) => other.id === thing.id);
      if (now && !same(now, item)) {
        tellChanged();
        throw new Error(words('overtakenOut'));
      }
      if (now) await removePart(hass, plantId, thing.id, words);
      const plant = await plantWhen(hass, plantId, (p) => !p[list].some((other) => other.id === thing.id));
      this.said = { ok: true, text: words(plant ? 'removed' : 'savedSlow', { name: item.name }) };
      this.settle(plant);
      // Without the new plant the list would still have it, and say what was done beside it.
      if (page.thing) page.leaveFor(this.addressOf(null));
    } catch (error) {
      note.replaceChildren(...outcome({ ok: false, text: reasonOf(error, words) }));
    }
  }
}
