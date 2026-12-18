import { describe, expect, it } from 'vitest';
import { isIsoDay, isMonthKey, isYearKey, periodFromParams, presetRange, rangeFromParams } from './periods';

// 2026-11-19 is a Thursday.
const today = '2026-11-19';

describe('presetRange', () => {
  it('counts today in the last 3 and 7 days', () => {
    expect(presetRange('last-3', today)).toEqual({ from: '2026-11-17', to: '2026-11-19' });
    expect(presetRange('last-7', today)).toEqual({ from: '2026-11-13', to: '2026-11-19' });
  });

  it('treats last week as the previous Monday to Sunday', () => {
    expect(presetRange('last-week', today)).toEqual({ from: '2026-11-09', to: '2026-11-15' });
    expect(presetRange('last-week', '2026-11-16')).toEqual({ from: '2026-11-09', to: '2026-11-15' }); // a Monday
    expect(presetRange('last-week', '2026-11-22')).toEqual({ from: '2026-11-09', to: '2026-11-15' }); // a Sunday
  });

  it('treats last month as the previous calendar month', () => {
    expect(presetRange('last-month', today)).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(presetRange('last-month', '2026-01-05')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(presetRange('last-month', '2028-03-31')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('crosses month and year ends', () => {
    expect(presetRange('last-7', '2027-01-02')).toEqual({ from: '2026-12-27', to: '2027-01-02' });
  });
});

describe('rangeFromParams', () => {
  it('is null with nothing set', () => {
    expect(rangeFromParams({}, today)).toBeNull();
    expect(rangeFromParams({ period: 'nonsense', from: 'bad' }, today)).toBeNull();
  });

  it('prefers a preset over from/to', () => {
    expect(rangeFromParams({ period: 'last-3', from: '2020-01-01' }, today)).toEqual({
      from: '2026-11-17',
      to: '2026-11-19',
      preset: 'last-3',
    });
  });

  it('takes a custom range, open-ended or swapped', () => {
    expect(rangeFromParams({ from: '2026-11-01' }, today)).toEqual({ from: '2026-11-01', to: '', preset: 'custom' });
    expect(rangeFromParams({ from: '2026-11-10', to: '2026-11-01' }, today)).toEqual({
      from: '2026-11-01',
      to: '2026-11-10',
      preset: 'custom',
    });
  });
});

describe('period parsing', () => {
  it('knows real months, days and years', () => {
    expect(isMonthKey('2026-12')).toBe(true);
    expect(isMonthKey('2026-13')).toBe(false);
    expect(isMonthKey('2026-00')).toBe(false);
    expect(isMonthKey('2026-1')).toBe(false);
    expect(isMonthKey('0001-01')).toBe(false);
    expect(isMonthKey(undefined)).toBe(false);
    expect(isIsoDay('2028-02-29')).toBe(true);
    expect(isIsoDay('2026-02-29')).toBe(false);
    expect(isIsoDay('2026-13-01')).toBe(false);
    expect(isIsoDay('2026-04-31')).toBe(false);
    expect(isYearKey('2026')).toBe(true);
    expect(isYearKey('99999')).toBe(false);
    expect(isYearKey('abc')).toBe(false);
  });

  it('falls back to this month with a note for a month that does not exist', () => {
    const p = periodFromParams({ m: '2026-13' }, '2026-12');
    expect(p.month).toBe('2026-12');
    expect(p.period).toMatchObject({ from: '2026-12-01', to: '2026-12-31', label: 'December 2026' });
    expect(p.note).toBe('Unknown month “2026-13”; showing December 2026.');
  });

  it('reads good months and years without a note', () => {
    expect(periodFromParams({ m: '2026-02' }, '2026-12')).toMatchObject({ month: '2026-02', yearMode: false, note: null });
    expect(periodFromParams({ y: '2025' }, '2026-12')).toMatchObject({ year: 2025, yearMode: true, note: null, period: { from: '2025-01-01', to: '2025-12-31' } });
    expect(periodFromParams({}, '2026-12')).toMatchObject({ month: '2026-12', note: null });
  });

  it('falls back to this year for a year that cannot be read', () => {
    const p = periodFromParams({ y: 'abc' }, '2026-12');
    expect(p).toMatchObject({ yearMode: true, year: 2026, note: 'Unknown year “abc”; showing 2026.' });
  });

  it('ignores impossible days in a Transactions range', () => {
    expect(rangeFromParams({ from: '2026-13-01', to: '2026-12-10' }, '2026-12-17')).toEqual({ from: '', to: '2026-12-10', preset: 'custom' });
    expect(rangeFromParams({ from: '2026-02-30' }, '2026-12-17')).toBeNull();
  });
});
