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
