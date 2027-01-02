// What the area Energy of the setup says: what is set up and whether it says
// something, as `bright_side/energy` tells it. It is set up in the options of
// Home Assistant (ADR-0015).

import { failure, keep, rows, SETTINGS, shapes } from './page-parts.js';
import { html } from './picture.js';

const ORDER = ['house', 'grid', 'battery', 'percent', 'capacity', 'reserve', 'buy', 'sell', 'plant_cost', 'plant_since'];

/** What is set up, as the list of areas names it in one line. */
export const groupsOf = (set) => [
  set.house === 'sensor' ? 'house' : null, set.grid ? 'grid' : null, set.battery || set.percent ? 'battery' : null,
  set.buy || set.sell ? 'prices' : null,
].filter(Boolean);

/** What is wrong with a part right now, as the key of a sentence; null when nothing is. */
export function troubleOf(part, { missing, late, statistics }) {
  if (missing.includes(part)) return 'saysNothing';
  if (late.includes(part)) return 'saysLate';
  return statistics.missing.includes(part) ? 'keepsNoStatistics' : null;
}

/** [[name, what is set]] for every part. */
export function energyRows({ words, hass, number }, energy) {
  const { set } = energy;
  const since = (date) => new Intl.DateTimeFormat(hass.locale?.language ?? hass.language, { dateStyle: 'long', timeZone: 'UTC' })
    .format(Date.parse(`${date}T12:00:00Z`));
  const kinds = { sensor: 'asSensor', calculated: 'asCalculated', number: 'asNumber' };
  const rows = ORDER.map((part) => {
    const value = set[part];
    const trouble = value ? troubleOf(part, energy) : null;
    const said = !value ? words('notSet')
      : part === 'plant_since' ? since(value)
        : part === 'reserve' && energy.now?.reserve !== null && energy.now?.reserve !== undefined
          ? `${number(energy.now.reserve)}\u00a0%`
          : words(kinds[value] ?? 'isSet');
    return [words(`energyName_${part}`), trouble ? `${said}, ${words(trouble)}` : said];
  });
  if (set.battery || set.percent) {
    const mode = words(set.battery_mode === 'suggest' ? 'modeSuggest' : 'modeShow');
    rows.splice(ORDER.indexOf('buy'), 0, [words('energyName_mode'), mode]);
  }
  return rows;
}

/** The area: what is set for house, grid, battery and prices, and the way to change it. */
export class EnergyArea {
  constructor(page) {
    this.page = page;
    this.root = html('div', { className: 'stack' });
  }

  update() {
    const { words, go, energy, failed } = this.page;
    const shown = energy ? [energy.set, energy.missing, energy.late, energy.statistics] : [energy === null, failed];
    keep(this.root, shown, () => {
      if (energy === null) return [html('section', { className: 'box' }, html('p', { textContent: words('needsRestart') }))];
      if (!energy) {
        return [html('section', { className: 'box' }, failed
          ? failure(words, { what: words('noInfo'), why: failed, retry: () => this.page.refresh() })
          : shapes(words, ['100%', '160px']))];
      }
      return [html('section', { className: 'box' },
        html('p', { className: 'muted', textContent: words('energyText') }),
        rows(energyRows(this.page, energy)),
        html('p', { className: 'small muted note-line', textContent: words('energyHow') }),
        go(SETTINGS, words('openSettings'), 'settings', 'button main'))];
    });
  }

  leave() {}
}
