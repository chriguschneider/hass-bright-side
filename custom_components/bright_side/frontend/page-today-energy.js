// What the first tab shows of the energy: the power right now, and the tiles
// that lead on to their tabs. It only reads, and a box or tile without its
// sensors is not there.

import { mark, icon } from './icons.js';
import { adviceOf } from './page-advice.js';
import { bars, topOfScale } from './page-bars.js';
import { dateIn } from './page-day.js';
import { broughtKey, moneyOf, sentences, versusUsual, whenOf } from './page-energy.js';
import { againstUsual, broughtOf, dayHours, hasPrices, isKnown, shareOf, wholeDay } from './page-energy-model.js';
import { amountOf } from './page-paged.js';
import { box } from './page-parts.js';
import { dayRange } from './page-periods.js';
import { nowOf } from './page-today-model.js';
import { adviseFacades } from './page-weather.js';
import { clockIn, languageOf } from './format.js';
import { html } from './picture.js';

const HOUR = 3_600_000;
const SYMBOLS = { sun: 'solar', house: 'homePower', battery: 'battery', grid: 'grid' };
const noon = (date) => Date.parse(`${date}T12:00:00Z`);
const kwh = (wh) => (isKnown(wh) ? wh / 1000 : null);

/** A power as it stands in a value. */
function powerOf(number, watts) {
  if (!isKnown(watts)) return '–';
  const small = Math.abs(watts) < 999.5;
  return `${number(small ? watts : watts / 1000, small ? 0 : 1)}\u00a0${small ? 'W' : 'kW'}`;
}

const percentOf = (number, value) => `${number(Math.round(value))}\u00a0%`;

/** When the battery is full, or how long it lasts; '' without an outlook. */
function battery(page, answer, charging, time) {
  const { words } = page;
  const { expected } = answer;
  if (!expected?.until) return '';
  const today = dateIn(time, page.hass.config?.time_zone);
  const at = (iso) => whenOf(page, today, iso);
  const soon = (iso) => Date.parse(iso) <= time + 60_000;
  if (charging) {
    if (!expected.full_at) return words('notFull', { time: at(expected.until) });
    return soon(expected.full_at) ? words('fullNow') : words('fullAt', { time: at(expected.full_at) });
  }
  if (!expected.empty_at) return words('lastsBeyond', { time: at(expected.until) });
  return soon(expected.empty_at) ? words('emptyNow') : words('lastsUntil', { time: at(expected.empty_at) });
}

/** The price per kWh of one direction, or null. */
function priceOf(page, answer, part) {
  const value = answer.now[part];
  if (!answer.set[part] || !isKnown(value)) return null;
  return page.words('perKwh', { value: moneyOf(page, answer.currency, value, true) });
}

/** The box "Now"; returns what it is drawn from, and how to draw it. */
export function nowBox(page, answer, time = Date.now()) {
  const { words, number } = page;
  const { set, now } = answer;
  const model = nowOf(answer, time);
  const usual = isKnown(model.usual) ? words('usualNow', { value: powerOf(number, model.usual) }) : null;
  const full = set.percent && isKnown(now.percent) ? `, ${percentOf(number, now.percent)}` : '';
  const head = {
    symbol: model.mode === 'sun' ? 'solar' : 'homePower',
    value: powerOf(number, model.head),
    text: words(model.mode === 'sun' ? 'fromSunNow' : 'usedNow'),
    line: model.mode === 'house' ? usual : null,
  };
  const rows = model.rows.map((row) => {
    let name = words(row.key);
    let line = null;
    if (row.part === 'house') line = usual;
    if (row.part === 'battery') {
      name += full;
      line = battery(page, answer, model.mode === 'sun' ? !model.discharging : model.charging, time) || null;
    }
    if (row.part === 'grid') line = priceOf(page, answer, model.exporting ? 'sell' : 'buy');
    return { tone: row.tone, symbol: SYMBOLS[row.part], name, line, value: row.value === undefined ? null : powerOf(number, row.value) };
  });
  const data = { head, split: model.split, rows };
  const draw = (title = words('nowTitle')) => {
    const big = html('p', { className: 'flow' }, icon(head.symbol),
      html('b', { className: 'number', textContent: head.value }), html('span', { className: 'say', textContent: head.text }));
    const split = model.split && html('div', { className: 'split', attributes: { 'aria-hidden': 'true' } }, ...model.split.map(({ tone, share }) => {
      const part = html('i', { className: `tone-${tone}` });
      part.style.flex = `0 0 ${Number((share * 100).toFixed(2))}%`;
      return part;
    }));
    return box(title, big,
      head.line ? html('p', { className: 'small muted', textContent: head.line }) : null,
      split || null,
      ...rows.map((row) => html('div', { className: 'row' }, html('i', { className: `dot tone-${row.tone}` }), icon(row.symbol),
        html('span', { className: 'text' }, html('span', { textContent: row.name }), row.line ? html('small', { textContent: row.line }) : null),
        row.value === null ? null : html('span', { className: 'value', textContent: row.value }))));
  };
  return { data, draw };
}

/** The hours of today, as the charts of the tiles show them. */
function hoursToday(page, answer, today, time) {
  const zone = page.hass.config?.time_zone;
  const span = dayRange(today, zone);
  const hours = dayHours({ ...span, today: answer.today, expected: answer.expected, now: time }, answer.set);
  const place = Math.round(((time - span.from) / HOUR) * 12) / 12;
  return { hours, now: place > 0 && place < hours.length ? place : null };
}

/**
 * The tiles of what the sensors say: [{ tab, key, symbol, title, value, small,
 * text, chart }], `chart` being what `bars` draws, or null.
 */
export function tilesOf(page, answer, time = Date.now()) {
  const { words, number, hass } = page;
  const { set, now: present } = answer;
  const today = dateIn(time, hass.config?.time_zone);
  const { hours, now } = hoursToday(page, answer, today, time);
  const sums = answer.today?.sums ?? null;
  const energy = (wh) => (isKnown(wh) ? amountOf(number, wh / 1000) : '–');
  const named = () => ({ label: '', name: '' });
  const any = (values) => values.some(isKnown);
  const tiles = [];
  const tile = (tab, key, symbol, title, value, text, chart = null, small = '') => tiles.push({ tab, key, symbol, title: words(title), value, text, chart, small });

  if (set.house) {
    const compared = againstUsual(hours, time);
    const chart = any(hours.map((h) => h.house)) ? {
      entries: hours.map((h) => ({ ...named(), full: kwh(h.house), missing: h.missing })),
      series: { full: { tone: 'other' } }, now,
      line: hours.some((h) => isKnown(h.usual)) ? { values: hours.map((h) => kwh(h.usual)), tone: 'text' } : null,
    } : null;
    tile('energy', 'consumption', 'homePower', 'consumptionTitle', energy(sums?.house),
      compared ? versusUsual(page, compared, today) : words('usedSoFar'), chart);

    const day = wholeDay(sums, hours, set);
    const share = shareOf(day);
    const fromGrid = set.grid && isKnown(day.grid) ? words(day.expected ? 'gridUntilMidnight' : 'gridSoFar', { value: energy(day.grid) }) : null;
    const stacked = hours.map((h) => ({ ...named(), parts: [h.parts.sun, h.parts.battery, h.parts.grid].map(kwh), missing: h.missing }));
    tile('energy', 'share', 'pie', 'shareTitle', share === null ? '–' : percentOf(number, share * 100),
      fromGrid ?? words(share === null ? 'shareUnknown' : 'homeMadeSoFar'),
      stacked.some((e) => any(e.parts)) ? { entries: stacked, series: { parts: [{ tone: 'sun' }, { tone: 'battery' }, { tone: 'grid' }] }, now } : null,
      share === null ? '' : words('homeMade'));
  }

  if (set.battery || set.percent) {
    // A suggestion takes the place of the outlook; without one the tile stays.
    // Where its prices are from is said on Energy.
    const advice = adviceOf(page, answer, time);
    const suggested = advice?.suggests ? `${advice.said} ${words('adviceNote')}` : null;
    if (set.percent) {
      const reserve = present.reserve;
      const drawn = hours.some((h) => isKnown(h.percent) || isKnown(h.percentExpected));
      const charging = isKnown(present.charged) && present.charged > (present.discharged ?? 0);
      tile('energy', 'battery', 'battery', 'batteryTitle', isKnown(present.percent) ? percentOf(number, present.percent) : '–',
        suggested ?? sentences(isKnown(reserve) ? words('reserveKey', { value: number(reserve) }) : null,
          battery(page, answer, charging, time) || (isKnown(reserve) ? null : words('chargeNow'))),
        drawn ? {
          entries: hours.map((h) => ({ ...named(), full: h.percent, pale: h.percentExpected, missing: h.missing })),
          series: { full: { tone: 'battery' }, pale: { tone: 'battery' } }, top: 100, now,
          threshold: reserve > 0 ? { value: reserve, text: '' } : null,
        } : null);
    } else {
      tile('energy', 'battery', 'battery', 'batteryTitle', energy(sums?.discharged), suggested ?? sentences(words('fromBatterySoFar')));
    }
  }

  if (page.facades) tiles.push(facadeTile(page, time));

  if (hasPrices(set)) {
    const brought = broughtOf(sums, set);
    const about = answer.paid_off?.share < 1 && answer.paid_off.about;
    const paid = about
      ? words('tilePaidOff', { date: new Intl.DateTimeFormat(languageOf(hass), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(noon(about)) })
      : null;
    tile('energy', 'money', 'cash', 'moneyTitle', moneyOf(page, answer.currency, brought),
      sentences(words(broughtKey(set, true)), paid));
  }
  return tiles;
}

/** The facades: what to do now, and the sun on the one it is about. */
export function facadeTile(page, time = Date.now()) {
  const { words, number, hass } = page;
  const advised = adviseFacades(page, time);
  const of = (kind) => advised.filter((a) => a.advice.kind === kind);
  const kind = ['shade', 'unknown', 'later'].find((k) => of(k).length) ?? 'open';
  const about = of(kind);
  const title = { shade: 'shadeNowTitle', unknown: 'partlyTitle', later: 'tileLater', open: 'tileOpen' }[kind];
  // The facade that is named, or else the one with the most sun today.
  const peak = (a) => Math.max(0, ...(a.hours?.entries ?? []).map((e) => e.full ?? e.pale ?? 0));
  const shown = (kind === 'open' ? [...advised].sort((a, b) => peak(b) - peak(a)) : about)[0];
  const { threshold, hours } = shown ?? {};
  const text = kind !== 'open' ? about.map((a) => a.facade.name).join(', ')
    : isKnown(threshold) ? words('thresholdKey', { value: number(threshold) }) : '';
  const chart = hours ? {
    entries: hours.entries.map((e) => ({ label: clockIn(hass, e.time, true), name: '', full: e.full, pale: e.pale, missing: e.missing })),
    top: topOfScale([threshold, ...hours.entries.flatMap((e) => [e.full, e.pale])]), now: hours.now,
    threshold: isKnown(threshold) ? { value: threshold, text: '' } : null,
  } : null;
  return { tab: 'weather', key: 'facades', symbol: 'weather', title: words('facadesTitle'), value: words(title), text, chart, small: '' };
}

const capital = (said) => said.charAt(0).toUpperCase() + said.slice(1);

/** What a tile shows, in the order it stands there; `leads` says that it leads on. */
export function tileContent({ words }, tile, leads = true) {
  const pic = tile.chart
    // A picture only: the tile is what is pressed.
    ? html('div', { className: 'pic', attributes: { inert: '', 'aria-hidden': 'true' } },
      bars({ ...tile.chart, small: true, numbers: false, words }))
    : null;
  return [
    html('span', { className: 'top' }, icon(tile.symbol), html('strong', { textContent: tile.title }), ...(leads ? [icon('more')] : [])),
    html('span', { className: 'number' }, html('b', { textContent: tile.value }),
      ...(tile.small ? [' ', html('small', { textContent: tile.small })] : [])),
    tile.text ? html('span', { className: 'small muted', textContent: tile.text }) : null,
    pic,
  ].filter(Boolean);
}

/** A tile is a link to its tab, with a name that says so. */
export function tileLink(page, tile) {
  const { words } = page;
  const tab = words({ energy: 'tabEnergy', weather: 'tabWeather' }[tile.tab]);
  const value = [tile.value, tile.small].filter(Boolean).join(' ');
  const link = page.go(page.address(tile.tab), '', `tile-${tile.key}`, 'box tile');
  link.setAttribute('aria-label', words('tileLink', { title: tile.title, value, text: tile.text ? sentences(capital(tile.text)) : '', tab }));
  link.append(...tileContent(page, tile));
  return link;
}
