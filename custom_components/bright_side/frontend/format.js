// Numbers and times the way the person looking at them writes them.

export const languageOf = (hass) => hass.locale?.language ?? hass.language;

export function numberIn(hass, value, digits = 0) {
  if (value === null || value === undefined) return '–';
  return new Intl.NumberFormat(languageOf(hass), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

/** A time of day; `short` leaves AM and PM away. */
export function clockIn(hass, time, short = false) {
  const format = hass.locale?.time_format;
  const options = {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: hass.config?.time_zone,
    ...(format === '12' ? { hour12: true } : format === '24' ? { hourCycle: 'h23' } : {}),
  };
  let writer = new Intl.DateTimeFormat(languageOf(hass), options);
  if (writer.resolvedOptions().hour12) writer = new Intl.DateTimeFormat(languageOf(hass), { ...options, hour: 'numeric' });
  const parts = writer.formatToParts(time);
  return parts.filter((p) => !short || p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
}

/**
 * One unit for a whole set of energies in kWh, so that they can be compared,
 * chosen by the best of them: { unit, digits, of(kwh) } with `of` giving the
 * number in that unit, null staying null. The limits are those of the rounded
 * number, so that nothing is ever written as 1000 Wh or 100.00 kWh.
 */
export function energyUnit(values) {
  const best = Math.max(0, ...[...values].map((v) => v ?? 0));
  const small = Math.round(best * 1000) < 1000;
  const factor = small ? 1000 : 1;
  return {
    unit: small ? 'Wh' : 'kWh',
    digits: small || Math.round(best * 100) >= 10_000 ? 0 : 2,
    of: (kwh) => (kwh === null || kwh === undefined ? null : kwh * factor),
  };
}
