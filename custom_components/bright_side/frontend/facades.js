// Adding, changing and removing a facade or a surface with panels. What they
// are is asked, checked and stored by the config flow of the integration, and
// only administrators may.

import { reasonOf } from './changes.js';
import { ask } from './day.js';
import { readForm, throughFlow } from './flow.js';

const FLOW = 'config/config_entries/subentries/flow';
// The integration starts anew with every change, which takes a second or two.
const PATIENCE = 30_000;
const PAUSE = 300;

const flowOf = (plantId, kind, id) => ({ handler: [plantId, kind], ...(id ? { subentry_id: id } : {}) });

/** Add a facade, or change the one with this `id`. `values`: { name, azimuth, tilt }; `more` as of `throughFlow`. */
export const saveFacade = (hass, plantId, values, id, words, more) =>
  throughFlow(hass, FLOW, flowOf(plantId, 'facade', id), values, words, more);

/** The same for a surface; `later` of `more` is asked which panels the new sensors replace. */
export const saveSurface = (hass, plantId, values, id, words, more) =>
  throughFlow(hass, FLOW, flowOf(plantId, 'surface', id), values, words, more);

/** All that is set for a surface. The plant the card reads does not say all of it. */
export const readSurface = (hass, plantId, id, words) => readForm(hass, FLOW, flowOf(plantId, 'surface', id), words);

/** Remove a facade, or a surface: both are parts of the entry. */
export async function removePart(hass, plantId, id, words) {
  try {
    await hass.callWS({ type: 'config_entries/subentries/delete', entry_id: plantId, subentry_id: id });
  } catch (error) {
    throw new Error(reasonOf(error, words));
  }
}

/**
 * The plant once it has started again and `arrived` says that the change is in
 * it; null when that takes too long.
 */
export async function plantWhen(hass, plantId, arrived, { patience = PATIENCE, pause = PAUSE } = {}) {
  const until = Date.now() + patience;
  while (Date.now() < until) {
    try {
      const plant = await ask(hass, 'layout', plantId);
      if (arrived(plant)) return plant;
    } catch {
      // Not set up for the moment.
    }
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  return null;
}

/** The key of the name for a direction, one of eight. */
export const nameKey = (azimuth) => `facade${Math.round(azimuth / 45) % 8}`;

/** A name for a new facade after the direction it faces, one that is still free. */
export function nameFor(azimuth, facades, words) {
  const name = words(nameKey(azimuth));
  const taken = new Set(facades.map((f) => f.name));
  let number = 1;
  while (taken.has(number > 1 ? `${name} ${number}` : name)) number++;
  return number > 1 ? `${name} ${number}` : name;
}
