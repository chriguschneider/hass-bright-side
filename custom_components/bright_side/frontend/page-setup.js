// The last tab, in two views of the same settings. The overview is a list of
// areas, each of which says what is set and opens over the page with a way back,
// and beside it what concerns the page itself. Step by step shows the same areas
// one after the other (page-steps.js).
//
// On top of the list is whether what the calculation needs arrives. Here the
// roofs and the facades are set up, the house is arranged, the weather source and
// the station are chosen and older days are fetched. What is set for the energy of
// the house is shown.

import { isArranged } from './config.js';
import { saveOptions } from './flow.js';
import { icon } from './icons.js';
import { namesOf } from './page-energy.js';
import { EnergyArea, groupsOf } from './page-energy-setup.js';
import { Arrange, isDrafted } from './page-arrange.js';
import { HistoryArea } from './page-history.js';
import { InputState, SOURCES, StationArea, WeatherArea } from './page-inputs.js';
import { arrow, box, choice, keep, lines, SETTINGS, shapes, toggle, wayBack } from './page-parts.js';
import { actions, bar, firstOpen, stateOfSteps, stepOf, STEPS, summary } from './page-steps.js';
import { SurfacesArea } from './page-surfaces.js';
import { html, quipped, svg } from './picture.js';

/** The areas in the order of all pages of this family: what it is about first. */
export const AREAS = { arrange: 'house', surfaces: 'panels', weather: 'weather', station: 'station', energy: 'energy', history: 'history' };

// How long the sheet laughs before its text is blacked out, in milliseconds.
const LAUGH = 800;

/** The sheet with the joke beside its switch: open, laughing or locked away. */
function sheet(locked) {
  const root = svg('svg', { class: 'joke', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('path', { d: 'M4 2.5h11l5 5v14H4zM15 2.5v5h5' }),
    svg('path', { class: 'grin', d: 'M8.5 11.2l1.3-1.4 1.3 1.4M13 11.2l1.3-1.4 1.3 1.4M8 14.2h8c-.4 2.8-2 4.3-4 4.3s-3.6-1.5-4-4.3z' }),
    svg('path', { class: 'censored', d: 'M6.5 10.4h11M6.5 14.4h11' }),
    svg('path', { class: 'straight', d: 'M9 18.7h6' }));
  let timer = null;
  const state = (name) => root.setAttribute('data-state', name);
  state(locked ? 'locked' : 'open');
  /** `laugh` once more before it is locked away, unless no movement is wanted. */
  const show = (lock, laugh = false) => {
    clearTimeout(timer);
    if (!lock) return void state('open');
    if (!laugh || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return void state('locked');
    state('laughing');
    timer = setTimeout(() => state('locked'), LAUGH);
  };
  return { root, show };
}

export class SetupTab {
  constructor(page) {
    this.page = page;
    this.list = html('section', { className: 'box areas' });
    this.inputs = new InputState(page);
    // Those that read and write for themselves while they are open.
    this.parts = { surfaces: new SurfacesArea(page), weather: new WeatherArea(page), station: new StationArea(page), energy: new EnergyArea(page), history: new HistoryArea(page) };
    const { words, admin } = page;
    this.about = box(words('thisPage'),
      admin ? toggle({
        title: words('inSidebar'), text: words('inSidebarText'), on: true,
        sure: {
          question: words('hideAsk'), no: words('hideNo'), yes: words('hideYes'), harmless: true,
          get text() {
            return words(isDrafted(page.insight.plant.entry_id) ? 'hideThenDraft' : 'hideThen');
          },
        },
        run: (on) => saveOptions(page.hass, page.insight.plant.entry_id, { show_in_sidebar: on }, words),
        failed: (error) => words('notSaved', { value: error.message }),
      }) : null,
      html('p', { className: 'small muted', textContent: words('whoMay') }));
    if (admin) {
      const more = page.go(SETTINGS, '', 'settings', 'row');
      more.append(lines(words('moreOptions'), words('moreOptionsText')), arrow());
      this.about.append(more);
    }
    // The choice between the two views, and how far the steps are.
    this.ways = choice({
      label: words('setupView'), careful: true, run: (view) => page.navigate(page.address('setup', page.plantId, view === 'steps' ? 'start' : null)),
      options: [['overview', words('overview')], ['steps', words('stepByStep')]],
    });
    this.count = html('span', { className: 'small muted', attributes: { role: 'status' } });
    this.line = html('div', { className: 'ways' }, this.ways.root, this.count);
    this.columns = html('div', { className: 'setup' }, html('div', { className: 'stack' }, this.inputs.root, this.list), this.about);
    this.overview = html('div', { className: 'stack' }, this.line, this.columns);
    this.ways.show('overview');
    this.root = html('div', {}, this.overview);
    // The steps that were open, which can be gone back to.
    this.visited = new Set();
  }

  /** The entities whose values the open area shows, for the page. */
  get watches() {
    return this.active?.flatMap((name) => this.parts[name]?.watches ?? []);
  }

  /** The last switch of this page; there once it is known how it stands. */
  fillHumour() {
    const { page } = this;
    const { words, admin, info } = page;
    if (!admin || typeof info?.no_humour !== 'boolean') return;
    if (this.humour) {
      if (this.humour.set(info.no_humour)) this.joke.show(info.no_humour);
      return;
    }
    this.joke = sheet(info.no_humour);
    this.humour = toggle({
      title: words('noHumour'), text: words('noHumourText'), on: info.no_humour, art: this.joke.root,
      run: async (on) => {
        await saveOptions(page.hass, page.insight.plant.entry_id, { no_humour: on }, words);
        // Not only with the next answer: the jokes go at once.
        page.info = { ...page.info, no_humour: on };
        page.update();
      },
      done: (on) => {
        this.joke.show(on, true);
        return words(on ? 'jokeLocked' : 'jokeOpen');
      },
      failed: (error) => words('notSaved', { value: error.message }),
    });
    this.about.append(this.humour);
  }

  update() {
    const { area, thing, insight } = this.page;
    const step = area === 'start' ? this.page.step : undefined;
    // Without a roof there is no house to show, only the areas that add one.
    if (insight) this.fillHumour();
    this.parts.surfaces.follow();
    if (area === 'start') {
      this.parts.history.peek();
      if (!step) return this.resume();
    }
    // Built once and kept: a field that is being filled in stays as it is.
    if (insight && (area === 'arrange' || step === 'house') && !this.arrange) this.arrange = new Arrange(this.page);
    if (insight) this.arrange?.update();
    if (area !== this.area || thing !== this.thing || step !== this.step) this.open(area, thing, step);
    if (!area) {
      this.parts.history.peek();
      this.inputs.update();
      this.fillList(insight.plant);
    } else if (step) {
      this.fillStep(step, thing);
    } else if (this.parts[area]) {
      this.parts[area].update();
    }
    // A roof can get another name while it is open.
    const title = thing ? this.parts.surfaces.title : null;
    if (title && thing === this.page.thing && this.title.textContent !== title) this.title.textContent = title;
  }

  /** What the steps read their state from. */
  get known() {
    const { words, info, plant, energy } = this.page;
    return { plant, info, energy, words, names: (parts) => namesOf(this.page, parts), history: this.parts.history, count: (count, key) => words(count === 1 ? key : `${key}s`, { count }) };
  }

  /** Step by step without a step: go on at the first one that is open, once that can be told. */
  resume() {
    const { page } = this;
    const { words, info, energy, failed } = page;
    if (((info === undefined || energy === undefined) && !failed) || !this.parts.history.peekedOnce) {
      this.leave();
      [this.area, this.step, this.thing, this.active] = [undefined, undefined, undefined, []];
      keep(this.root, 'resume', () => [html('div', { className: 'stack' }, shapes(words, ['100%', '44px'], ['100%', '140px']))]);
      return;
    }
    page.leaveFor(page.address('setup', page.plantId, `start/${firstOpen(stateOfSteps(this.known))}`));
  }

  /** Somebody goes to another tab, or the page goes away. */
  leave() {
    for (const part of Object.values(this.parts)) part.leave();
  }

  /** Show the list, an area, a step or a thing in it. The focus goes along, unless the page has just been opened. */
  open(area, thing, step) {
    const { words } = this.page;
    const { area: before, thing: left, step: last } = this;
    const moved = before !== undefined;
    const pressed = this.line.contains?.(this.root.getRootNode?.().activeElement);
    this.area = area;
    this.thing = thing;
    this.step = step;
    if (area !== before || step !== last) for (const name of this.active ?? []) this.parts[name]?.leave();
    this.active = step ? STEPS[step]?.parts ?? [] : area ? [area] : [];
    this.shown = undefined;
    this.ways.show(area === 'start' ? 'steps' : 'overview');
    this.count.textContent = step ? stepOf(words, step) : '';
    if (!area) {
      this.overview.replaceChildren(this.line, this.columns);
      this.root.replaceChildren(this.overview);
      this.fillList(this.page.insight.plant);
      if (pressed) this.ways.items[0].focus({ preventScroll: true });
      else if (moved) this.list.querySelector(`[data-focus="${before}"]`)?.focus({ preventScroll: true });
      return;
    }
    const name = thing ? this.parts.surfaces.title : step ? words(step === 'done' ? 'setUp' : `stepTitle_${step}`) : words(`${area}Title`);
    this.title = html('h2', { tabIndex: -1, textContent: name || words(`${area === 'start' ? 'surfaces' : area}Title`) });
    this.host = html('div', { className: 'stack' });
    if (step && !thing) {
      this.bar = html('div');
      this.buttons = html('div');
      const head = step === 'done' ? [] : [html('div', {}, this.title, html('p', { className: 'muted', textContent: words(`stepText_${step}`) }),
        step === 'roofs' ? html('p', { className: 'small muted', textContent: words('savedAtOnce') }) : null)];
      this.root.replaceChildren(html('div', { className: 'stack wizard' }, this.line, this.bar, ...head, this.host, this.buttons));
    } else {
      this.inside = (area === 'arrange' ? this.arrange : this.parts[step ? 'surfaces' : area])?.root ?? html('div');
      this.host.append(this.inside);
      const up = !thing ? wayBack(words('tabSetup'), () => this.page.navigate(this.page.address('setup')))
        : wayBack(words(step ? `stepName_${step}` : `${area}Title`),
          () => this.page.navigate(this.page.address('setup', this.page.plantId, step ? `start/${step}` : area)));
      this.root.replaceChildren(html('div', { className: 'area-head' }, up), this.title, this.host);
    }
    if (!moved) return;
    // Back on the row it was opened from, which is there once the list is filled.
    if (!step) this.parts[area]?.update();
    else this.fillStep(step, thing);
    const row = area === before && step === last && left && !thing && this.root.querySelector(`[data-focus="${CSS.escape(left)}"]`);
    if (pressed && !row) this.ways.items[1].focus({ preventScroll: true });
    else (row || this.title).focus({ preventScroll: true });
  }

  /** What a step holds now: the bar, its areas and what leads on. */
  fillStep(step, thing) {
    const { page } = this;
    const { words, insight } = page;
    const known = this.known;
    const { plant } = known;
    const states = stateOfSteps(known);
    if (thing) return void this.parts.surfaces.update();
    if (step !== 'done') this.visited.add(step);
    const marks = [step, Object.values(states), [...this.visited]];
    keep(this.bar, marks, () => [bar(page, step, states, this.visited)]);
    if (step === 'done') {
      // Drawn anew only when something it says has changed: a link keeps the focus.
      const said = [...marks, Object.values(STEPS).map((s) => s.says(known)), Boolean(known.info?.forecast), Boolean(known.energy?.set.house), plant.facades?.length ?? 0, plant.surfaces.length];
      keep(this.host, said, () => summary(page, known, states, this.title));
      return;
    }
    const { parts, needsRoof } = STEPS[step];
    const blocked = needsRoof && !plant.surfaces.length;
    const house = step === 'house' && !blocked;
    keep(this.host, [step, blocked, house && Boolean(this.arrange)], () => {
      if (blocked) {
        const back = page.go(page.address('setup', page.plantId, 'start/roofs'), words('addRoofFirst'), 'roofs', 'button');
        return [html('section', { className: 'box' }, html('p', { textContent: words('needsRoof') }), html('div', { className: 'buttons' }, back))];
      }
      return parts.map((name) => {
        if (name === 'arrange') return this.arrange ? this.house() : shapes(words, ['100%', '220px']);
        const { root } = this.parts[name];
        return parts.length > 1 ? html('div', { className: 'stack' }, html('h2', { textContent: words(`${name}Title`) }), root) : root;
      });
    });
    if (house) this.fillQuip();
    keep(this.buttons, [step, states[step], plant.entry_id], () => [html('div', { className: 'buttons step-actions' }, ...actions(page, step, states[step]))]);
    if (blocked) return;
    for (const name of parts) if (insight || name !== 'arrange') this.parts[name]?.update();
  }

  /** The house of the step, under a heading that may wink. */
  house() {
    this.modelHead = html('div');
    this.modelQuip = undefined;
    return html('div', { className: 'stack' }, this.modelHead, this.arrange.root);
  }

  fillQuip() {
    const { words, info } = this.page;
    if (!this.modelHead) return;
    // Not before it is known that jokes are wanted.
    const quip = info?.no_humour === false ? words('quipModel') : null;
    keep(this.modelHead, quip, () => [quipped(html('h2', { textContent: words('houseSoFar') }), quip)]);
  }

  /** What is set in an area, in one line. */
  saysOf(area, { entry_id: plantId, surfaces, facades = [], arrangement }) {
    const { words, info } = this.page;
    const panels = surfaces.reduce((sum, s) => sum + s.panels.length, 0);
    const source = info?.forecast && (SOURCES[info.forecast.source] ?? info.forecast.source);
    return {
      arrange: () => words(isDrafted(plantId) ? 'unsaved' : isArranged(arrangement ?? {}) ? 'byHand' : 'byItself'),
      surfaces: () => [[surfaces.length, 'countSurface'], [panels, 'countPanel'], [facades.length, 'countFacade']]
        .filter(([count]) => count).map(([count, key]) => words(count === 1 ? key : `${key}s`, { count })).join(', '),
      weather: () => (!info ? '' : source ?? words('notChosen')),
      station: () => (!info ? '' : words(info.station ? 'chosen' : 'notChosen')),
      energy: () => {
        const { energy } = this.page;
        if (!energy) return '';
        const parts = groupsOf(energy.set);
        return parts.length ? namesOf(this.page, parts) : words('notChosen');
      },
      history: () => {
        const { since, energyLeft } = this.parts.history;
        return [since, energyLeft ? words('historyEnergyShort') : null].filter(Boolean).join(' · ');
      },
    }[area]();
  }

  fillList(plant) {
    const { page } = this;
    const { words } = page;
    const shown = Object.keys(AREAS).map((area) => [area, this.saysOf(area, plant)]);
    keep(this.list, shown, () => shown.map(([area, text]) => {
      const row = page.go(page.address('setup', page.plantId, area), '', area, 'row');
      row.append(html('i', { className: 'round' }, icon(AREAS[area])), lines(words(`${area}Title`), text), arrow());
      return row;
    }));
  }
}
