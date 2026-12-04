import { describe, expect, it } from 'vitest';
import { findDateText, parseDate, parsePeriod } from './dates';

// A Friday.
const today = '2026-12-04';

describe('Ask Tally dates', () => {
  it('reads a month and day without a year as the latest one already past', () => {
    expect(parseDate('November 20', today)).toBe('2026-11-20');
    expect(parseDate('Nov 20th', today)).toBe('2026-11-20');
    expect(parseDate('20 November', today)).toBe('2026-11-20');
    expect(parseDate('11/20', today)).toBe('2026-11-20');
    expect(parseDate('December 10', today)).toBe('2025-12-10');
    expect(parseDate('Dec 4', today)).toBe('2026-12-04');
  });

  it('keeps a year when one is given', () => {
    expect(parseDate('November 20, 2025', today)).toBe('2025-11-20');
    expect(parseDate('11/20/26', today)).toBe('2026-11-20');
    expect(parseDate('2026-11-20', today)).toBe('2026-11-20');
    expect(parseDate('Feb 30 2026', today)).toBeNull();
  });

  it('reads days relative to today', () => {
    expect(parseDate('today', today)).toBe('2026-12-04');
    expect(parseDate('yesterday', today)).toBe('2026-12-03');
    expect(parseDate('the day before yesterday', today)).toBe('2026-12-02');
    expect(parseDate('3 days ago', today)).toBe('2026-12-01');
    expect(parseDate('a week ago', today)).toBe('2026-11-27');
    expect(parseDate('Friday', today)).toBe('2026-12-04');
    expect(parseDate('last Friday', today)).toBe('2026-11-27');
    expect(parseDate('Monday', today)).toBe('2026-11-30');
    expect(parseDate('next Monday', today)).toBe('2026-12-07');
  });

  it('reads "the 1st" as this month, or last month when it is still ahead', () => {
    expect(parseDate('the 1st', today)).toBe('2026-12-01');
    expect(parseDate('on the 15th', today)).toBe('2026-11-15');
    expect(parseDate('the 15th', today, 'future')).toBe('2026-12-15');
  });

  it('takes the closer date for recurring income, and crosses the new year', () => {
    expect(parseDate('Jan 1', today, 'nearest')).toBe('2027-01-01');
    expect(parseDate('starting January', today, 'nearest')).toBe('2027-01-01');
    expect(parseDate('Nov 15', today, 'nearest')).toBe('2026-11-15');
    expect(parseDate('Dec 30', '2027-01-02')).toBe('2026-12-30');
  });

  it('returns null for words that are not a date', () => {
    expect(parseDate('soon', today)).toBeNull();
    expect(parseDate('', today)).toBeNull();
    expect(parseDate(undefined, today)).toBeNull();
  });

  it('reads stretches of days', () => {
    expect(parsePeriod('November', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(parsePeriod('in December', today)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(parsePeriod('last month', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(parsePeriod('last month', '2027-01-10')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(parsePeriod('this year', today)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(parsePeriod('2025', today)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(parsePeriod('the last 30 days', today)).toEqual({ from: '2026-11-05', to: '2026-12-04' });
    expect(parsePeriod('Dec 2', today)).toEqual({ from: '2026-12-02', to: '2026-12-02' });
  });

  it('finds the date words in a sentence', () => {
    expect(findDateText('I need to enter an income of $400 for the date November 20')).toBe('november 20');
    expect(findDateText('spent $35 at the farmers market yesterday')).toBe('yesterday');
    expect(findDateText('paid $12 on 11/28')).toBe('11/28');
    expect(findDateText('spent $35')).toBeNull();
  });
});
