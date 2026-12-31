// Changes to the card configuration, as the editor makes them. Pure: every
// function returns a new configuration that holds only what differs from the
// automatic layout, so a surface nobody touched is not mentioned in it.

import { changesOf, gapOf, placesOf } from './layout.js';

const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const isEmpty = (o) => !Object.keys(o).length;

/** The key of a surface: as it is written already, or its name if unique. */
function keyOf(config, surface, surfaces) {
  const all = config.surfaces ?? {};
  if (surface.name in all) return surface.name;
  if (surface.id in all) return surface.id;
  const twins = surfaces.filter((s) => s.name === surface.name).length > 1;
  return twins ? surface.id : surface.name;
}

const DEFAULTS = (value) =>
  value === undefined || value === null || value === false || value === '' ||
  (Array.isArray(value) && value.every((v) => v === 0)) ||
  (typeof value === 'object' && !Array.isArray(value) && isEmpty(value));

/** Set or, with an empty value, remove settings of the card itself. */
export function withOptions(config, patch) {
  const next = { ...config, ...patch };
  for (const [key, value] of Object.entries(next)) {
    // `false` is a choice here: facades and slider are shown by default.
    if (value === undefined || value === null || value === '' || value === true) delete next[key];
  }
  return next;
}

/** Change settings of one surface. */
export function withSurface(config, surface, patch, surfaces) {
  const key = keyOf(config, surface, surfaces);
  const changes = { ...(config.surfaces?.[key] ?? {}), ...patch };
  // Places are rows and columns of a numbering; with another numbering they
  // would put the panels somewhere nobody chose.
  if ('columns' in patch || 'column_first' in patch) delete changes.panels;
  for (const [name, value] of Object.entries(changes)) {
    if (DEFAULTS(value)) delete changes[name];
  }
  const all = { ...config.surfaces, [key]: changes };
  if (isEmpty(changes)) delete all[key];
  const next = { ...config, surfaces: all };
  if (isEmpty(all)) delete next.surfaces;
  return next;
}

/** Put a panel on a place; a panel that is there takes the old one. */
export function withPanel(config, surface, label, place, surfaces) {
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
  return withSurface(config, surface, { panels }, surfaces);
}

/** Forget everything about a surface, its obstacles included. */
export function withoutSurface(config, surface) {
  const all = { ...config.surfaces };
  delete all[surface.name];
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
  return next;
}

function withObstacles(config, obstacles) {
  const next = { ...config, obstacles };
  if (!obstacles.length) delete next.obstacles;
  return next;
}

/** A new obstacle in the largest gap; a dormer fills it. */
export function withNewObstacle(config, block, type, surfaces) {
  const wanted = type === 'dormer' ? 2 : 1;
  const place = gapOf(block, wanted, wanted, type === 'dormer');
  const surface = keyOf(config, block.surface, surfaces);
  return withObstacles(config, [...(config.obstacles ?? []), { type, surface, ...place }]);
}

export const withObstacle = (config, index, patch) =>
  withObstacles(config, config.obstacles.map((o, i) => (i === index ? { ...o, ...patch } : o)));

export const withoutObstacle = (config, index) =>
  withObstacles(config, config.obstacles.filter((_, i) => i !== index));
