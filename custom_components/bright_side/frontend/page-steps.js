// The setup step by step: the other view of the same settings (ADR-0012). A
// step holds the areas of the overview, and whether it is done is read from the
// plant. Only that somebody left a step out is remembered, in the browser.

import { isArranged } from './config.js';
import { icon, mark } from './icons.js';
import { isDrafted } from './page-arrange.js';
import { hasEnergy } from './page-energy-model.js';
import { groupsOf } from './page-energy-setup.js';
import { SOURCES } from './page-inputs.js';
import { box, lines } from './page-parts.js';
import { html } from './picture.js';

const roofed = ({ surfaces }) => surfaces.length > 0;

/**
 * The steps in their order. `parts` are the areas a step holds, `shows` what
 * the area of the roofs and facades is to show of itself, `kind` what can be
 * opened below it. `done` reads the state, `says` what is set.
 */
export const STEPS = {
  roofs: {
    parts: ['surfaces'], shows: 'roof', kind: 'roof', symbol: 'panels',
    done: ({ plant }) => roofed(plant),
    says: ({ plant, count }) => (roofed(plant) ? count(plant.surfaces.length, 'countSurface') : ''),
  },
  panels: {
    parts: ['surfaces'], shows: 'panels', needsRoof: true, symbol: 'solar',
    done: ({ plant }) => roofed(plant) && plant.surfaces.every((s) => s.panels.length),
    says: ({ plant, count }) => {
      const panels = plant.surfaces.reduce((sum, s) => sum + s.panels.length, 0);
      return panels ? count(panels, 'countPanel') : '';
    },
  },
  house: {
    parts: ['arrange'], needsRoof: true, symbol: 'house',
    done: ({ plant }) => !isDrafted(plant.entry_id) && isArranged(plant.arrangement ?? {}),
    says: ({ plant, words }) => (!roofed(plant) ? '' : words(isDrafted(plant.entry_id) ? 'unsaved' : isArranged(plant.arrangement ?? {}) ? 'byHand' : 'byItself')),
  },
  facades: {
    parts: ['surfaces'], shows: 'facade', kind: 'facade', symbol: 'look',
    done: ({ plant }) => Boolean(plant.facades?.length),
    says: ({ plant, count }) => (plant.facades?.length ? count(plant.facades.length, 'countFacade') : ''),
  },
  weather: {
    parts: ['weather', 'station'], symbol: 'weather',
    done: ({ info }) => Boolean(info?.forecast),
    says: ({ info, words }) => [
      info?.forecast && (SOURCES[info.forecast.source] ?? info.forecast.source),
      info?.station && words('withStation'),
    ].filter(Boolean).join(', '),
  },
  history: {
    parts: ['history'], needsRoof: true, symbol: 'history',
    done: ({ history }) => history.fetched,
    says: ({ history }) => history.since,
  },
  energy: {
    parts: ['energy'], symbol: 'energy',
    done: ({ energy }) => hasEnergy(energy?.set),
    says: ({ energy, names }) => (hasEnergy(energy?.set) ? names(groupsOf(energy.set)) : ''),
  },
};

/** What can stand in an address after `start`: a step, or the summary. */
export const STEP_NAMES = [...Object.keys(STEPS), 'done'];

const ORDER = Object.keys(STEPS);
const KEY = 'bright-side:left-out:';
// Where the browser stores nothing, for as long as the window is open.
const kept = new Map();

/** The steps of a plant that were left out in this browser. */
export function leftOut(plantId) {
  try {
    return new Set(JSON.parse(globalThis.localStorage.getItem(KEY + plantId)) ?? []);
  } catch {
    return new Set(kept.get(plantId));
  }
}

export function leaveOut(plantId, step, out) {
  const steps = leftOut(plantId);
  if (out === steps.has(step)) return;
  if (out) steps.add(step);
  else steps.delete(step);
  kept.set(plantId, [...steps]);
  try {
    globalThis.localStorage.setItem(KEY + plantId, JSON.stringify([...steps]));
  } catch {
    // Kept above.
  }
}

/** 'done', 'left' or 'open' for every step. What is done is no longer left out. */
export function stateOfSteps(known) {
  const { entry_id: plantId } = known.plant;
  return Object.fromEntries(ORDER.map((name) => {
    const done = STEPS[name].done(known);
    if (done) leaveOut(plantId, name, false);
    return [name, done ? 'done' : leftOut(plantId).has(name) ? 'left' : 'open'];
  }));
}

/** Where somebody who comes back goes on. */
export const firstOpen = (states) => ORDER.find((name) => states[name] === 'open') ?? 'done';

const addressOf = (page, step) => page.address('setup', page.plantId, `start/${step}`);

/** A link that looks like a button; `first` is done before it is followed. */
function action(page, path, text, focus, className = '', first = () => {}) {
  const link = html('a', { href: path, textContent: text, className: `button ${className}`.trim() });
  link.dataset.focus = focus;
  link.addEventListener('click', (event) => {
    first();
    page.follow(path)(event);
  });
  return link;
}

/** Where somebody is: done has a check mark, the open one is filled, left out is dashed. */
export function bar(page, current, states, visited) {
  const { words } = page;
  const now = ORDER.indexOf(current);
  return html('ol', { className: 'steps', attributes: { 'aria-label': words('steps') } }, ...ORDER.map((name, i) => {
    const state = states[name];
    const pressed = name !== current && (state !== 'open' || i < now || visited.has(name));
    const inside = pressed ? page.go(addressOf(page, name), '', `step-${name}`) : html('span');
    inside.append(
      html('i', { attributes: { 'aria-hidden': 'true' } }, state === 'done' && name !== current ? icon('ok') : String(i + 1)),
      html('b', { textContent: words(`stepName_${name}`) }),
      html('span', { className: 'unseen', textContent: `, ${words(`step_${state}`)}` }));
    const item = html('li', { className: state === 'done' ? 'done' : state === 'left' ? 'left-out' : '' }, inside);
    if (name === current) item.setAttribute('aria-current', 'step');
    return item;
  }));
}

/** On to the next one, back, and leaving out what is not done. */
export function actions(page, current, state) {
  const { words } = page;
  const { entry_id: plantId } = page.plant;
  const now = ORDER.indexOf(current);
  const next = addressOf(page, ORDER[now + 1] ?? 'done');
  return [
    action(page, next, words(now === ORDER.length - 1 ? 'finish' : 'next'), 'next', 'main', () => leaveOut(plantId, current, false)),
    now > 0 ? action(page, addressOf(page, ORDER[now - 1]), words('stepBack'), 'previous') : null,
    state === 'done' ? null : action(page, next, words('leaveOut'), 'leave', 'plain', () => leaveOut(plantId, current, true)),
  ].filter(Boolean);
}

/** The number of a step, for the line above the bar. */
export const stepOf = (words, current) => {
  const now = ORDER.indexOf(current);
  return now < 0 ? '' : words('stepOf', { now: now + 1, all: ORDER.length });
};

/** The last one: what works now, what takes some days, and what is set. */
export function summary(page, known, states, title) {
  const { words } = page;
  const { plant, info, energy } = known;
  const ready = roofed(plant);
  const source = Boolean(info?.forecast);
  title.textContent = words(ready ? 'setUp' : 'setUpNoRoof');
  const list = (heading, keys) => box(words(heading), html('ul', {}, ...keys.map((key) => html('li', { textContent: words(key) }))));
  const now = [
    ...(ready ? ['nowPanels', 'nowHouse'] : []),
    ...(ready && source ? ['nowForecast'] : []),
    ...(ready && plant.facades?.length ? ['nowFacades'] : []),
    ...(energy?.set.house ? ['nowEnergy'] : []),
  ];
  const later = ready ? ['laterVerdict', 'laterShade', ...(source ? ['laterHits'] : [])] : [];
  return [
    html('div', { className: `status ${ready ? 'ok' : 'notice'}` }, mark(ready ? 'ok' : 'notice'),
      html('div', { className: 'text' }, title, ready ? null : html('p', { textContent: words('setUpNoRoofText') }))),
    now.length ? list('worksNow', now) : null,
    later.length ? list('takesDays', later) : null,
    box(words('whatIsSet'), ...ORDER.map((name) => {
      const done = states[name] === 'done';
      const said = states[name] === 'left' ? words('step_left') : STEPS[name].says(known) || words(`step_${states[name]}`);
      return html('div', { className: 'row' }, html('i', { className: 'round' }, icon(STEPS[name].symbol)),
        lines(words(`stepName_${name}`), said),
        action(page, addressOf(page, name), words(done ? 'change' : 'catchUp'), `change-${name}`));
    })),
    html('div', { className: 'buttons' }, action(page, page.address('today'), words('goToToday'), 'today', 'main')),
  ].filter(Boolean);
}
