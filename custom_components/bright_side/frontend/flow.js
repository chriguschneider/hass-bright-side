// The dialogs of Home Assistant that the integration checks and stores its
// settings with. What is changed here sends the requests those dialogs send
// (ADR-0012), so nothing is checked in two places; only administrators may.

import { reasonOf } from './changes.js';

/** The values a form is opened with, so that none is lost that is not asked here. */
const givenIn = (step) => Object.fromEntries(
  (step.data_schema ?? [])
    .map((field) => [field.name, field.description?.suggested_value ?? field.default])
    .filter(([, value]) => value !== undefined && value !== null),
);

const hasErrors = ({ errors }) => Boolean(errors && Object.keys(errors).length);

/**
 * Open a flow, change `values` in its first form and leave all that follows as
 * it is. Throws an Error with what went wrong, and with `fields` where the
 * server said which one: { field: text }.
 */
export async function throughFlow(hass, url, start, values, words) {
  let open = null;
  try {
    let step = await hass.callApi('POST', url, start);
    if (step.type !== 'form') throw new Error(step.reason ?? step.type);
    let changed = values;
    while (step.type === 'form') {
      const { step_id: asked } = step;
      open = step.flow_id;
      step = await hass.callApi('POST', `${url}/${open}`, { ...givenIn(step), ...changed });
      // Asked the same again, even without a word: it was not taken.
      if (step.type === 'form' && (hasErrors(step) || step.step_id === asked)) throw { body: { errors: step.errors ?? {} } };
      changed = {};
    }
    open = null;
    if (step.type !== 'create_entry' && step.reason !== 'reconfigure_successful') throw new Error(step.reason ?? step.type);
  } catch (error) {
    // A flow nobody finishes stays open until Home Assistant restarts.
    if (open) await hass.callApi('DELETE', `${url}/${open}`).catch(() => {});
    throw Object.assign(new Error(reasonOf(error, words)), { fields: error?.body?.errors });
  }
}

/** Change options of a plant. */
export const saveOptions = (hass, plantId, values, words) =>
  throughFlow(hass, 'config/config_entries/options/flow', { handler: plantId }, values, words);
