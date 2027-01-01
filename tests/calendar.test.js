// Day, week, month and year with paging: the days of a period, how far one can
// page, what it is compared with, and the bar. All dates are invented.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  before, KINDS, monthOf, PERIOD_STYLE, periodBar, periodOf, yearOf,
} from '../custom_components/bright_side/frontend/page-calendar.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const span = ({ start, end, days }) => [start, end, days.length];
const of = (kind, offset, today, options) => span(periodOf(kind, offset, today, options));

describe('the days of a period', () => {
  it('are the present ones and those one back', () => {
    const today = '2026-06-17'; // a Wednesday
    expect(of('day', 0, today)).toEqual(['2026-06-17', '2026-06-17', 1]);
    expect(of('day', -1, today)).toEqual(['2026-06-16', '2026-06-16', 1]);
    expect(of('week', 0, today)).toEqual(['2026-06-15', '2026-06-21', 7]);
    expect(of('week', -1, today)).toEqual(['2026-06-08', '2026-06-14', 7]);
    expect(of('month', 0, today)).toEqual(['2026-05-19', '2026-06-17', 30]);
    expect(of('month', -1, today)).toEqual(['2026-05-01', '2026-05-31', 31]);
    expect(of('month', -2, today)).toEqual(['2026-04-01', '2026-04-30', 30]);
    expect(of('year', 0, today)).toEqual(['2025-07-01', '2026-06-17', 352]);
    expect(of('year', -1, today)).toEqual(['2025-01-01', '2025-12-31', 365]);
  });

  it('start a week on Monday', () => {
    expect(of('week', 0, '2026-06-15')).toEqual(['2026-06-15', '2026-06-21', 7]);
    expect(of('week', 0, '2026-06-21')).toEqual(['2026-06-15', '2026-06-21', 7]);
  });

  it('go over the turn of the year', () => {
    const today = '2027-01-01'; // a Friday
    expect(of('day', -1, today)).toEqual(['2026-12-31', '2026-12-31', 1]);
    expect(of('week', 0, today)).toEqual(['2026-12-28', '2027-01-03', 7]);
    expect(of('week', -1, today)).toEqual(['2026-12-21', '2026-12-27', 7]);
    expect(of('month', -1, today)).toEqual(['2026-12-01', '2026-12-31', 31]);
    expect(of('month', -13, today)).toEqual(['2025-12-01', '2025-12-31', 31]);
  });

  it('know the leap day', () => {
    const today = '2028-02-29';
    expect(of('day', 0, today)).toEqual([today, today, 1]);
    expect(of('day', -1, '2028-03-01')).toEqual([today, today, 1]);
    expect(of('week', 0, today)).toEqual(['2028-02-28', '2028-03-05', 7]);
    expect(of('month', 0, today)).toEqual(['2028-01-31', today, 30]);
    expect(of('month', -1, '2028-03-01')).toEqual(['2028-02-01', today, 29]);
    expect(of('year', 0, today)).toEqual(['2027-03-01', today, 366]);
    expect(of('year', -1, '2029-07-01')).toEqual(['2028-01-01', '2028-12-31', 366]);
  });

  // The days on which the clocks change in Europe, North America and New Zealand.
  it.each([
    '2026-03-29', '2026-10-25', '2026-03-08', '2026-11-01', '2026-04-05', '2026-09-27',
  ])('are whole ones around %s, when the clocks change', (date) => {
    for (const kind of KINDS) {
      for (const offset of [0, -1]) {
        const { days } = periodOf(kind, offset, date);
        expect(new Set(days).size).toBe(days.length);
        days.slice(1).forEach((day, i) => expect(Date.parse(day) - Date.parse(days[i])).toBe(86_400_000));
      }
    }
    expect(periodOf('day', 0, date).days).toEqual([date]);
    expect(periodOf('week', 0, date).days).toHaveLength(7);
    expect(periodOf('week', 0, date).days).toContain(date);
    expect(periodOf('month', 0, date).days).toHaveLength(30);
  });

  it('are never none on the 1st, on the 31st and on 1 January', () => {
    for (const today of ['2026-05-01', '2026-05-31', '2027-01-01']) {
      expect(monthOf(0, today)).toHaveLength(30);
      expect(monthOf(0, today).at(-1)).toBe(today);
      const months = new Set(yearOf(0, today).map((day) => day.slice(0, 7)));
      expect(months.size).toBe(12);
      expect(yearOf(0, today).at(-1)).toBe(today);
    }
    expect(of('month', -1, '2026-05-01')).toEqual(['2026-04-01', '2026-04-30', 30]);
    expect(of('month', -1, '2026-05-31')).toEqual(['2026-04-01', '2026-04-30', 30]);
    expect(of('year', 0, '2027-01-01')).toEqual(['2026-02-01', '2027-01-01', 335]);
    expect(of('year', -1, '2027-01-01')).toEqual(['2026-01-01', '2026-12-31', 365]);
  });
});

describe('paging', () => {
  const today = '2026-06-17';
  const ends = (kind, offset, options) => {
    const { back, next } = periodOf(kind, offset, today, options);
    return { back, next };
  };

  it('goes back as long as the one before has something', () => {
    expect(ends('day', 0, { first: '2026-06-16' }).back).toBe(true);
    expect(ends('day', -1, { first: '2026-06-16' }).back).toBe(false);
    expect(ends('week', 0, { first: '2026-06-14' }).back).toBe(true);
    expect(ends('week', 0, { first: '2026-06-15' }).back).toBe(false);
    expect(ends('month', 0, { first: '2026-05-31' }).back).toBe(true);
    expect(ends('month', 0, { first: '2026-06-01' }).back).toBe(false);
    expect(ends('month', -1, { first: '2026-05-01' }).back).toBe(false);
    expect(ends('year', 0, { first: '2025-12-31' }).back).toBe(true);
    expect(ends('year', 0, { first: '2026-01-01' }).back).toBe(false);
    expect(ends('year', -1, { first: '2025-01-01' }).back).toBe(false);
  });

  it('does not go back when there is nothing yet', () => {
    for (const kind of KINDS) {
      expect(ends(kind, 0, { first: null }).back).toBe(false);
      expect(ends(kind, 0).back).toBe(false);
    }
  });

  it('ends at the present', () => {
    for (const kind of KINDS) {
      expect(ends(kind, 0).next).toBe(false);
      expect(ends(kind, -1).next).toBe(true);
      expect(periodOf(kind, 1, today).offset).toBe(0);
    }
  });

  it('goes one day ahead for the forecast, and only with Day', () => {
    const ahead = { ahead: true, first: '2026-01-01' };
    expect(ends('day', 0, ahead).next).toBe(true);
    expect(ends('day', 1, ahead)).toEqual({ back: true, next: false });
    expect(of('day', 1, today, ahead)).toEqual(['2026-06-18', '2026-06-18', 1]);
    expect(periodOf('day', 2, today, ahead).offset).toBe(1);
    for (const kind of ['week', 'month', 'year']) {
      expect(ends(kind, 0, ahead).next).toBe(false);
      expect(periodOf(kind, 1, today, ahead).offset).toBe(0);
    }
  });
});

describe('the time to compare with', () => {
  const compared = (kind, offset, today) => span(before(periodOf(kind, offset, today)));

  it('is the 30 days before the last 30', () => {
    expect(compared('month', 0, '2026-06-17')).toEqual(['2026-04-19', '2026-05-18', 30]);
    expect(compared('month', 0, '2028-03-15')).toEqual(['2028-01-16', '2028-02-14', 30]);
  });

  it('is the 12 months before the last 12', () => {
    expect(compared('year', 0, '2026-06-17')).toEqual(['2024-07-01', '2025-06-17', 352]);
  });

  it('is the year before a whole year', () => {
    expect(compared('year', -1, '2026-06-17')).toEqual(['2024-01-01', '2024-12-31', 366]);
  });

  it('gets across 29 February', () => {
    expect(compared('year', 0, '2028-02-29')).toEqual(['2026-03-01', '2027-02-28', 365]);
    expect(compared('year', 0, '2029-02-28')).toEqual(['2027-03-01', '2028-02-29', 366]);
    expect(compared('year', 0, '2029-02-27')).toEqual(['2027-03-01', '2028-02-27', 364]);
    expect(compared('year', -1, '2029-07-01')).toEqual(['2027-01-01', '2027-12-31', 365]);
    expect(compared('month', 0, '2028-03-29')).toEqual(['2028-01-30', '2028-02-28', 30]);
    expect(compared('month', -1, '2028-03-29')).toEqual(['2028-01-01', '2028-01-31', 31]);
  });

  it('is the one right before for a day, a week and a whole month', () => {
    expect(compared('day', 0, '2026-06-17')).toEqual(['2026-06-16', '2026-06-16', 1]);
    expect(compared('week', -1, '2026-06-17')).toEqual(['2026-06-01', '2026-06-07', 7]);
    expect(compared('month', -3, '2026-06-17')).toEqual(['2026-02-01', '2026-02-28', 28]);
  });

  it('leaves the length of a month to its rule', () => {
    // Months of ten days, counted from a fixed day.
    const start = Date.UTC(2026, 0, 1);
    const date = (n) => new Date(start + n * 86_400_000).toISOString().slice(0, 10);
    const tenDays = (offset, today) => {
      const at = (Math.floor((Date.parse(today) - start) / 86_400_000 / 10) + offset) * 10;
      return Array.from({ length: 10 }, (_, i) => date(at + i));
    };
    const options = { rules: { month: tenDays }, first: date(0) };
    const now = periodOf('month', 0, date(35), options);
    expect(span(now)).toEqual([date(30), date(39), 10]);
    expect(span(before(now, options))).toEqual([date(20), date(29), 10]);
    const back = periodOf('month', -2, date(35), options);
    expect(span(back)).toEqual([date(10), date(19), 10]);
    expect([back.back, back.next]).toEqual([true, true]);
    expect(periodOf('month', -3, date(35), options).back).toBe(false);
    expect(span(before(back, options))).toEqual([date(0), date(9), 10]);
  });
});

describe('the bar', () => {
  const texts = {
    label: 'Period', day: 'Day', week: 'Week', month: 'Month', year: 'Year', earlier: 'Earlier', later: 'Later',
  };
  let choose;
  let step;
  let bar;
  let radios;
  let back;
  let name;
  let next;

  beforeEach(() => {
    fakeDom(vi);
    choose = vi.fn();
    step = vi.fn();
    bar = periodBar({ texts, choose, step });
    const [group, pager] = bar.root.children;
    radios = group.children;
    [back, name, next] = pager.children;
  });
  afterEach(() => vi.unstubAllGlobals());

  const show = (kind, offset, text, options) =>
    bar.show(periodOf(kind, offset, '2026-06-17', { first: '2026-01-01', ...options }), text);

  it('offers four periods and reports the choice', () => {
    show('month', 0, 'Last 30 days');
    expect(radios.map((r) => r.textContent)).toEqual(['Day', 'Week', 'Month', 'Year']);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true', 'false']);
    expect(name.textContent).toBe('Last 30 days');
    radios[1].click();
    expect(choose).toHaveBeenCalledWith('week');
  });

  it('works with the keyboard', () => {
    show('day', 0, '17 June');
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1, -1]);
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowRight' });
    Object.defineProperty(event, 'target', { value: radios[0] });
    bar.root.children[0].dispatchEvent(event);
    expect(choose).toHaveBeenCalledWith('week');
    expect(FakeElement.focused).toBe(radios[1]);
    // The arrows are buttons of the browser: Tab reaches them, Enter presses them.
    for (const arrow of [back, next]) expect([arrow.localName, arrow.type]).toEqual(['button', 'button']);
  });

  it('reports a step and says what the arrows do', () => {
    show('week', -1, '8–14 June');
    expect(back.getAttribute('aria-label')).toBe('Earlier');
    expect(next.getAttribute('aria-label')).toBe('Later');
    expect(name.getAttribute('role')).toBe('status');
    back.click();
    next.click();
    expect(step.mock.calls).toEqual([[-1], [1]]);
  });

  it('keeps a disabled arrow visible and does nothing with it', () => {
    show('year', 0, 'Last 12 months', { first: null });
    for (const arrow of [back, next]) {
      expect(arrow.getAttribute('aria-disabled')).toBe('true');
      expect(arrow.hidden).toBe(false);
      arrow.click();
    }
    expect(step).not.toHaveBeenCalled();
    show('day', 0, '17 June', { ahead: true });
    expect(next.getAttribute('aria-disabled')).toBe('false');
  });

  it('brings its style along', () => {
    expect(PERIOD_STYLE).toContain('.pager');
  });
});
