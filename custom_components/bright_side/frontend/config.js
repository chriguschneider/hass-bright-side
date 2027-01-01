// The card configuration: checking it, and changing it as the editor does.
// Pure: every change returns a new configuration that holds only what differs
// from the automatic layout, so a surface nobody touched is not mentioned.

import { changesOf, gapOf, placesOf } from './layout.js';

const OBSTACLES = ['dormer', 'chimney', 'window'];
const LOOKS = ['home-assistant', 'bubble'];
const TURNS = [0, 90, 180, 270];
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPair = (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);

function withoutNulls(value) {
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== null).map(([k, v]) => [k, withoutNulls(v)]),
  );
}

/** Refuse a configuration the layout cannot draw, with a message that helps. */
export function validateConfig(config) {
  const fail = (what) => {
    throw new Error(`bright-side-card: ${what}`);
  };
  if (!isObject(config)) fail('no configuration');
  // A key without a value is what is left when somebody deletes the lines
  // below it.
  config = withoutNulls(config);
  if (config.look !== undefined && !LOOKS.includes(config.look)) fail(`"look" must be one of: ${LOOKS.join(', ')}`);
  if (config.rotate !== undefined && !TURNS.includes(config.rotate)) fail(`"rotate" must be one of: ${TURNS.join(', ')}`);
  if (config.surfaces !== undefined && !isObject(config.surfaces)) {
    fail('"surfaces" must list the surfaces by name or ID');
  }
  for (const [name, changes] of Object.entries(config.surfaces ?? {})) {
    if (!isObject(changes)) fail(`"surfaces: ${name}" must be a list of settings`);
    const { columns, move, panels } = changes;
    if (columns !== undefined && !(Number.isInteger(columns) && columns > 0)) {
      fail(`"columns" of ${name} must be a whole number from 1 up`);
    }
    if (move !== undefined && !isPair(move)) fail(`"move" of ${name} must be [right, down]`);
    if (panels !== undefined && !isObject(panels)) fail(`"panels" of ${name} must be label: [row, column]`);
    for (const [label, place] of Object.entries(panels ?? {})) {
      if (!isPair(place) || !place.every(Number.isInteger)) {
        fail(`panel "${label}" of ${name} needs a place like [row, column]`);
      }
    }
  }
  if (config.obstacles !== undefined && !Array.isArray(config.obstacles)) fail('"obstacles" must be a list');
  for (const o of config.obstacles ?? []) {
    if (!isObject(o) || !OBSTACLES.includes(o.type)) fail(`an obstacle needs a "type": ${OBSTACLES.join(', ')}`);
    if (typeof o.surface !== 'string') fail(`a ${o.type} needs its "surface"`);
    for (const key of ['row', 'column', 'width', 'height']) {
      if (!Number.isFinite(o[key])) fail(`a ${o.type} needs a number for "${key}"`);
    }
    if (o.width <= 0 || o.height <= 0) fail(`a ${o.type} needs a "width" and "height" above 0`);
  }
  const { hidden_facades: hidden } = config;
  if (hidden !== undefined && !(Array.isArray(hidden) && hidden.every((name) => typeof name === 'string'))) {
    fail('"hidden_facades" must be a list of names');
  }
  return config;
}

const ARRANGEMENT = ['rotate', 'surfaces', 'obstacles', 'hidden_facades'];

/** Whether a card says itself how the house is drawn. */
export const isArranged = (config) => ARRANGEMENT.some((key) => config[key] !== undefined);

/**
 * The configuration a card is drawn with: its own arrangement, or the one
 * stored for the house. Never a mixture: a card that was arranged before the
 * house was has to look the same after it.
 */
export const arrangedConfig = (config, stored) => (isArranged(config) ? config : { ...config, ...stored });

/** Take the whole arrangement out: what is left follows the house. */
export const withoutArrangement = (config) =>
  Object.fromEntries(Object.entries(config).filter(([key]) => !ARRANGEMENT.includes(key)));

// What the editor of a card sets; anything else in it belongs to somebody else.
const OWN = ['title', 'look', 'numbers', 'facades', ...ARRANGEMENT];

/** Whether anything of a card was set. */
export const isSet = (config) => OWN.some((key) => config[key] !== undefined);

/** A card as it was added; what Home Assistant keeps in it stays. */
export const withoutSettings = (config) =>
  Object.fromEntries(Object.entries(config).filter(([key]) => !OWN.includes(key)));

const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const isEmpty = (o) => !Object.keys(o).length;

/**
 * The same arrangement with every surface under its ID. In YAML somebody may
 * write names; a surface that gets a new one would lose what belongs to it.
 * Several surfaces can share a name: each gets the settings written there. A
 * name nobody has stays as it is, and so does an obstacle on more than one.
 */
export function byId(config, surfaces) {
  const named = (name) => (surfaces.some((s) => s.id === name) ? [] : surfaces.filter((s) => s.name === name));
  const next = { ...config };
  if (config.surfaces) {
    next.surfaces = {};
    for (const [key, changes] of Object.entries(config.surfaces)) {
      const meant = named(key);
      // What is written under the ID counts, as it does in the picture.
      for (const { id } of meant) if (!(id in config.surfaces)) next.surfaces[id] = changes;
      if (!meant.length) next.surfaces[key] = changes;
    }
  }
  if (config.obstacles) {
    next.obstacles = config.obstacles.map((o) => {
      const meant = named(o.surface);
      return meant.length === 1 ? { ...o, surface: meant[0].id } : o;
    });
  }
  return next;
}

/**
 * An arrangement without what the plant no longer has, in the order in which the
 * integration returns it (`current` in arrangement.py).
 */
export function withoutGone(config, { surfaces, facades = [] }) {
  const named = (key, all) => all.filter(({ id, name }) => id === key || name === key);
  const next = { ...config };
  if (config.surfaces) {
    next.surfaces = Object.fromEntries(Object.entries(config.surfaces).flatMap(([key, { panels = {}, ...changes }]) => {
      const meant = named(key, surfaces);
      const places = Object.entries(panels).filter(([label]) => meant.some((s) => s.panels.some((p) => p.label === label)));
      if (places.length) changes.panels = Object.fromEntries(places);
      return meant.length && !isEmpty(changes) ? [[key, changes]] : [];
    }));
    if (isEmpty(next.surfaces)) delete next.surfaces;
  }
  if (config.obstacles) next.obstacles = config.obstacles.filter((o) => named(o.surface, surfaces).length);
  if (config.hidden_facades) next.hidden_facades = config.hidden_facades.filter((key) => named(key, facades).length);
  for (const key of ['obstacles', 'hidden_facades']) if (!next[key]?.length) delete next[key];
  return next;
}

const DEFAULTS = (value) =>
  value === undefined || value === null || value === false || value === '' ||
  (Array.isArray(value) && value.every((v) => v === 0)) ||
  (typeof value === 'object' && !Array.isArray(value) && isEmpty(value));

const AUTOMATIC = { look: LOOKS[0], rotate: 0 };

/** Set or, with an empty value, remove settings of the card itself. */
export function withOptions(config, patch) {
  const next = { ...config, ...patch };
  for (const [key, value] of Object.entries(next)) {
    // `false` is a choice here: facades and numbers are shown by default.
    if ([undefined, null, '', true].includes(value) || value === AUTOMATIC[key]) delete next[key];
  }
  return next;
}

/** Change settings of one surface, in a configuration by ID. */
export function withSurface(config, surface, patch) {
  const changes = { ...settingsOf(config, surface), ...patch };
  // Places are rows and columns of a numbering; with another numbering they
  // would put the panels somewhere nobody chose.
  if (('columns' in patch || 'column_first' in patch) && !('panels' in patch)) delete changes.panels;
  for (const [name, value] of Object.entries(changes)) {
    if (DEFAULTS(value)) delete changes[name];
  }
  const all = { ...config.surfaces, [surface.id]: changes };
  if (isEmpty(changes)) delete all[surface.id];
  const next = { ...config, surfaces: all };
  if (isEmpty(all)) delete next.surfaces;
  return next;
}

/** The settings of a surface, in a configuration by ID. */
export const settingsOf = (config, surface) => config.surfaces?.[surface.id] ?? {};

/**
 * Change settings of a surface from a form. `before` are its settings when the
 * form was opened: typing "12" passes through "1", and with the number of then
 * the places of then come back.
 */
export function withSettings(config, surface, value, before) {
  const now = settingsOf(config, surface);
  const columns = value.columns >= 1 ? Math.round(value.columns) : undefined;
  const wanted = { ...value, columns };
  const patch = Object.fromEntries(
    Object.entries(wanted).filter(([key, v]) => (v || undefined) !== (now[key] || undefined)),
  );
  if (isEmpty(patch)) return config;
  const numbering = (s) => JSON.stringify([s.columns || null, Boolean(s.column_first)]);
  if (('columns' in patch || 'column_first' in patch) && numbering({ ...now, ...patch }) === numbering(before)) {
    patch.panels = before.panels;
  }
  return withSurface(config, surface, patch);
}

/** Put a panel on a place; a panel that is there takes the old one. */
export function withPanel(config, surface, label, place) {
  const changes = changesOf(config, surface);
  const places = placesOf(surface, changes);
  const from = places.get(label);
  if (!from || same(from, place)) return config;
  for (const [other, at] of places) {
    if (same(at, place)) places.set(other, from);
  }
  places.set(label, place);
  const automatic = placesOf(surface, { ...changes, panels: undefined });
  const panels = Object.fromEntries(
    [...places].filter(([l, at]) => !same(at, automatic.get(l))),
  );
  return withSurface(config, surface, { panels });
}

/** Forget everything about a surface, its obstacles included. */
export function withoutSurface(config, surface) {
  const all = { ...config.surfaces };
  delete all[surface.id];
  const next = { ...config, surfaces: all };
  if (isEmpty(all)) delete next.surfaces;
  return withObstacles(next, (config.obstacles ?? []).filter(
    (o) => o.surface !== surface.name && o.surface !== surface.id,
  ));
}

export function withoutLayout(config) {
  const next = { ...config };
  delete next.surfaces;
  delete next.obstacles;
  delete next.hidden_facades;
  return next;
}

/** Show or hide one facade. Written down is its ID, whatever was there. */
export function withFacade(config, facade, shown) {
  const others = (config.hidden_facades ?? []).filter((key) => key !== facade.name && key !== facade.id);
  const next = { ...config, hidden_facades: shown ? others : [...others, facade.id] };
  if (!next.hidden_facades.length) delete next.hidden_facades;
  return next;
}

function withObstacles(config, obstacles) {
  const next = { ...config, obstacles };
  if (!obstacles.length) delete next.obstacles;
  return next;
}

/** A new obstacle in the largest gap; a dormer fills it. */
export function withNewObstacle(config, block, type) {
  const wanted = type === 'dormer' ? 2 : 1;
  const place = gapOf(block, wanted, wanted, type === 'dormer');
  return withObstacles(config, [...(config.obstacles ?? []), { type, surface: block.surface.id, ...place }]);
}

export const withObstacle = (config, index, patch) =>
  withObstacles(config, config.obstacles.map((o, i) => (i === index ? { ...o, ...patch } : o)));

export const withoutObstacle = (config, index) =>
  withObstacles(config, config.obstacles.filter((_, i) => i !== index));
