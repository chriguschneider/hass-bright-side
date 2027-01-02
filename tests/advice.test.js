// The suggestion for the battery in words (ADR-0016), in Node.
import { describe, expect, it } from 'vitest';
import { adviceOf } from '../custom_components/bright_side/frontend/page-advice.js';
import { energyRows } from '../custom_components/bright_side/frontend/page-energy-setup.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';

const NOW = Date.parse('2026-06-13T14:20:00Z');
const page = (lang = 'en') => ({
  words: pageTextFor(lang),
  number: (v, digits = 0) => v.toFixed(digits),
  hass: { language: lang, locale: { language: lang, time_format: '24' }, config: { time_zone: 'UTC' } },
});
const stretch = (action, start, end, energy = 3000) => ({ action, start: `2026-06-${start}:00Z`, end: `2026-06-${end}:00Z`, energy });
const answer = (suggestion) => ({ currency: 'CHF', set: { battery: true }, suggestion });
const suggest = (...stretches) => answer({ state: 'suggest', missing: null, gain: 1.2, stretches });
const plain = (said) => said.replace(/\u00a0/g, ' ');

describe('the suggestion for the battery', () => {
  it('is not there in the mode show', () => {
    expect(adviceOf(page(), { currency: 'CHF', set: {} }, NOW)).toBeNull();
  });

  it('says what, from when to when, how much and what it brings', () => {
    const said = adviceOf(page(), suggest(stretch('sell', '13T18:00', '13T20:00')), NOW);
    expect(plain(said.said)).toBe('Sell about 3 kWh from the battery between 18:00 and 20:00. That brings about CHF 1.20 more than leaving it alone.');
    expect(said.note).toBe('A suggestion. Bright Side switches nothing.');
  });

  it('names tomorrow and the night, and two stretches together', () => {
    const said = adviceOf(page(), suggest(stretch('keep', '13T22:00', '14T02:00', 1500), stretch('charge', '14T03:00', '14T05:00')), NOW);
    expect(plain(said.said)).toBe('Keep about 1.5 kWh in the battery between 22:00 today and 02:00 tomorrow and buy from the grid instead. '
      + 'Charge about 3 kWh from the grid into the battery tomorrow between 03:00 and 05:00. Together that brings about CHF 1.20 more than leaving it alone.');
    expect(plain(adviceOf(page(), suggest(stretch('sell', '13T22:00', '14T00:00')), NOW).said)).toContain('between 22:00 and 00:00');
  });

  it('is written in Swiss German without ß', () => {
    const said = adviceOf(page('de'), suggest(stretch('sell', '13T18:00', '13T20:00')), NOW);
    expect(plain(said.said)).toContain('Verkaufe zwischen 18:00 und 20:00 etwa 3 kWh aus der Batterie.');
    expect(said.said + said.note).not.toContain('ß');
  });

  it('says one sentence when there is nothing to do or something is missing', () => {
    expect(adviceOf(page(), answer({ state: 'leave', stretches: [] }), NOW).said).toBe('The battery does best by itself until the end of tomorrow.');
    for (const missing of ['house', 'battery', 'late', 'prices', 'forecast', 'usual', 'price_history']) {
      for (const lang of ['en', 'de']) {
        const said = adviceOf(page(lang), answer({ state: 'unknown', missing, stretches: [] }), NOW);
        expect(said.said).toMatch(/\.$/);
        expect(said.said).not.toContain('adviceMissing');
        expect(said.note).toBe('');
      }
    }
  });

  it('is gone once a stretch is over', () => {
    expect(adviceOf(page(), suggest(stretch('sell', '13T12:00', '13T14:00')), NOW)).toBeNull();
  });

  it('has the mode in the setup, only with a battery', () => {
    const energy = (set) => ({ set: { battery: false, percent: false, ...set }, missing: [], late: [], statistics: { missing: [] } });
    const names = (set) => energyRows(page(), energy(set)).map(([name, value]) => `${name}: ${value}`);
    expect(names({ battery: true })).toContain('What is done about the battery: only shown');
    expect(names({ percent: true, battery_mode: 'suggest' })).toContain('What is done about the battery: suggestions, nothing is switched');
    expect(names({}).join()).not.toContain('What is done');
  });
});

describe('where the prices of a suggestion come from', () => {
  it('is said under it', () => {
    const note = (prices) => adviceOf(page(), answer({ state: 'leave', stretches: [], prices }), NOW).note;
    expect(note('fixed')).toBe('A suggestion. Bright Side switches nothing.');
    expect(note('known')).toContain('the coming prices your sensor names');
    expect(note('past')).toContain('as usual at that hour in the last 7 days');
    expect(note('mixed')).toContain('Where a coming price is not known');
    for (const prices of ['known', 'past', 'mixed']) expect(adviceOf(page('de'), answer({ state: 'leave', stretches: [], prices }), NOW).note).not.toContain('ß');
  });
});
