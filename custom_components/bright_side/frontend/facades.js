// Adding, changing and removing a facade. What a facade is, is asked, checked
// and stored by the config flow of the integration, and only administrators may.

import { reasonOf } from './changes.js';
import { ask } from './day.js';
import { throughFlow } from './flow.js';

const FLOW = 'config/config_entries/subentries/flow';
// The integration starts anew with every change, which takes a second or two.
const PATIENCE = 30_000;
const PAUSE = 300;

/** Add a facade, or change the one with this `id`. `values`: { name, azimuth, tilt }. */
export const saveFacade = (hass, plantId, values, id, words) =>
  throughFlow(hass, FLOW, { handler: [plantId, 'facade'], ...(id ? { subentry_id: id } : {}) }, values, words);

export async function removeFacade(hass, plantId, id, words) {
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
