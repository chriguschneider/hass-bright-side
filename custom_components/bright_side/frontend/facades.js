// Adding, changing and removing a facade. What a facade is, is asked, checked
// and stored by the config flow of the integration: these are the requests the
// dialog of Home Assistant sends (ADR-0012), and only administrators may.

import { ask } from './day.js';

const FLOW = 'config/config_entries/subentries/flow';
// The integration starts anew with every change, which takes a second or two.
const PATIENCE = 30_000;
const PAUSE = 300;

/** An event of the window: every card reads the plant again. */
export const PLANT_CHANGED = 'bright-side-plant-changed';

/** What went wrong, in the words of whoever said it. */
function reasonOf(error) {
  const { errors, message } = error?.body ?? {};
  if (errors) return Object.entries(errors).map(([field, said]) => `${field}: ${said}`).join(', ');
  return String(message ?? error?.message ?? error?.error ?? error);
}

/** The values a form is opened with, so that none is lost that is not asked here. */
const givenIn = (step) => Object.fromEntries(
  (step.data_schema ?? [])
    .map((field) => [field.name, field.description?.suggested_value ?? field.default])
    .filter(([, value]) => value !== undefined && value !== null),
);

/** Add a facade, or change the one with this `id`. `values`: { name, azimuth, tilt }. */
export async function saveFacade(hass, plantId, values, id) {
  let open = null;
  try {
    const step = await hass.callApi('POST', FLOW, { handler: [plantId, 'facade'], ...(id ? { subentry_id: id } : {}) });
    if (step.type !== 'form') throw new Error(step.reason ?? step.type);
    open = step.flow_id;
    const result = await hass.callApi('POST', `${FLOW}/${open}`, { ...givenIn(step), ...values });
    if (result.type === 'form') throw { body: { errors: result.errors } };
    open = null;
    if (result.type !== 'create_entry' && result.reason !== 'reconfigure_successful') {
      throw new Error(result.reason ?? result.type);
    }
  } catch (error) {
    // A flow nobody finishes stays open until Home Assistant restarts.
    if (open) await hass.callApi('DELETE', `${FLOW}/${open}`).catch(() => {});
    throw new Error(reasonOf(error));
  }
}

export async function removeFacade(hass, plantId, id) {
  try {
    await hass.callWS({ type: 'config_entries/subentries/delete', entry_id: plantId, subentry_id: id });
  } catch (error) {
    throw new Error(reasonOf(error));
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
