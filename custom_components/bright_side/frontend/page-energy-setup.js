// What the area Energy of the setup says: what is set up and whether it says
// something, as `bright_side/energy` tells it. It is set up in the options of
// Home Assistant (ADR-0015). Pure, except for the words.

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
  return ORDER.map((part) => {
    const value = set[part];
    const trouble = value ? troubleOf(part, energy) : null;
    const said = !value ? words('notSet')
      : part === 'plant_since' ? since(value)
        : part === 'reserve' && energy.now?.reserve !== null && energy.now?.reserve !== undefined
          ? `${number(energy.now.reserve)}\u00a0%`
          : words(kinds[value] ?? 'isSet');
    return [words(`energyName_${part}`), trouble ? `${said}, ${words(trouble)}` : said];
  });
}
