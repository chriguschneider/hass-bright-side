// The dialogs of Home Assistant that the integration checks and stores its
// settings with. What is changed here sends the requests those dialogs send
// (ADR-0012), so nothing is checked in two places; only administrators may.

import { reasonOf } from './changes.js';

const OPTIONS = 'config/config_entries/options/flow';

/** The values a form is opened with, so that none is lost that is not asked here. */
const givenIn = (step) => Object.fromEntries(
  (step.data_schema ?? [])
    .map((field) => [field.name, field.description?.suggested_value ?? field.default])
    .filter(([, value]) => value !== undefined && value !== null),
);

const hasErrors = ({ errors }) => Boolean(errors && Object.keys(errors).length);

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What the server found wrong, in the words its own dialog has for it:
 * { fields: { field: text }, message }. A dialog sends keys of texts, and the
 * check of a value by Home Assistant itself a sentence.
 */
async function inWords(hass, url, { handler }, { errors, description_placeholders: values }) {
  const [category, place] = url === OPTIONS ? ['options', 'options'] : ['config_subentries', `config_subentries.${handler[1]}`];
  let localize;
  try {
    localize = await hass.loadBackendTranslation?.(category, 'bright_side');
  } catch {
    // Without the texts of the dialog its key has to do.
  }
  const known = Object.entries(errors).map(([field, said]) => [field, said, localize?.(`component.bright_side.${place}.error.${said}`, values ?? {})]);
  return {
    fields: Object.fromEntries(known.map(([field, said, text]) => [field, text || said])),
    message: known.map(([field, said, text]) => text || `${field}: ${said}`).join(' '),
  };
}

/**
 * Open a flow, change `values` in its first form and leave all that follows as
 * it is, except what `later(step)` returns for a form after the first; null
 * ends it there. `was` holds values as they were shown to whoever changes them:
 * when one is different by now, nothing is sent. Nothing is stored before the
 * last form. With `patient` a later form that was refused is asked again, as
 * `later(step, wrong)`. Resolves to whether it was stored.
 *
 * Throws an Error with what went wrong; with `fields` where the server said
 * which one ({ field: text }), and with `overtaken` when `was` is no longer so.
 */
export async function throughFlow(hass, url, start, values, words, { later = () => ({}), was = {}, patient = false } = {}) {
  let open = null;
  try {
    let step = await hass.callApi('POST', url, start);
    if (step.type !== 'form') throw new Error(step.reason ?? step.type);
    let changed = values;
    let first = true;
    while (step.type === 'form') {
      const { step_id: asked } = step;
      open = step.flow_id;
      const given = givenIn(step);
      const overtaken = (step.data_schema ?? []).some(({ name }) => Object.hasOwn(was, name) && !same(was[name], given[name]));
      if (overtaken) throw Object.assign(new Error(words('overtaken')), { overtaken });
      step = await hass.callApi('POST', `${url}/${open}`, { ...given, ...changed });
      // Asked the same again, even without a word: it was not taken.
      const refused = step.type === 'form' && (hasErrors(step) || step.step_id === asked) ? { ...step, errors: step.errors ?? {} } : null;
      if (refused && (first || !patient)) throw { body: refused };
      if (step.type !== 'form') break;
      first = false;
      changed = await later(step, refused && (await inWords(hass, url, start, refused)));
      if (changed === null) {
        await hass.callApi('DELETE', `${url}/${open}`).catch(() => {});
        return false;
      }
    }
    open = null;
    if (step.type !== 'create_entry' && step.reason !== 'reconfigure_successful') throw new Error(step.reason ?? step.type);
    return true;
  } catch (error) {
    // A flow nobody finishes stays open until Home Assistant restarts.
    if (open) await hass.callApi('DELETE', `${url}/${open}`).catch(() => {});
    if (error?.overtaken) throw error;
    const { fields, message } = error?.body?.errors ? await inWords(hass, url, start, error.body) : {};
    throw Object.assign(new Error(message || reasonOf(error, words)), { fields });
  }
}

/** The values of the first form of a flow, which is closed again: nothing is stored. */
export async function readForm(hass, url, start, words) {
  try {
    const step = await hass.callApi('POST', url, start);
    if (step.type !== 'form') throw new Error(step.reason ?? step.type);
    await hass.callApi('DELETE', `${url}/${step.flow_id}`).catch(() => {});
    return givenIn(step);
  } catch (error) {
    throw new Error(reasonOf(error, words));
  }
}

// The change that is being stored.
let last = Promise.resolve();

/**
 * Change options of a plant, one change after the other: the dialog stores all
 * options at once, and two of them open together would undo each other.
 */
export function saveOptions(hass, plantId, values, words, more) {
  const mine = last.then(() => throughFlow(hass, OPTIONS, { handler: plantId }, values, words, more));
  last = mine.catch(() => {});
  return mine;
}

/**
 * The options of a plant as they are now. No command tells them, because they
 * name places (ADR-0002); the dialog does, to administrators. It is opened and
 * closed again. The weather entity is in its second form, which is there only
 * with this source; as that one is never answered, nothing is stored.
 */
export async function readOptions(hass, plantId, words) {
  let step = null;
  try {
    step = await hass.callApi('POST', OPTIONS, { handler: plantId });
    if (step.type !== 'form') throw new Error(step.reason ?? step.type);
    const given = givenIn(step);
    if (given.forecast_source !== 'meteoswiss') return given;
    step = await hass.callApi('POST', `${OPTIONS}/${step.flow_id}`, given);
    return { ...givenIn(step), ...given };
  } catch (error) {
    throw new Error(reasonOf(error, words));
  } finally {
    if (step?.type === 'form') await hass.callApi('DELETE', `${OPTIONS}/${step.flow_id}`).catch(() => {});
  }
}
