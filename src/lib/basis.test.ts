import { describe, expect, it } from 'vitest';
import { actualBasis } from './basis';
import { monthPeriod, yearPeriod } from './periods';

describe('basis captions', () => {
  const today = '2026-12-17';
  it('says a month in progress is actual so far', () => {
    expect(actualBasis(monthPeriod('2026-12'), today)).toBe('Actual, Dec 1–17 (so far)');
  });
  it('says this year is year to date', () => {
    expect(actualBasis(yearPeriod(2026), today)).toBe('Actual, Jan 1–Dec 17 (year to date)');
  });
  it('names a finished month or year in full', () => {
    expect(actualBasis(monthPeriod('2026-11'), today)).toBe('Actual, November 2026');
    expect(actualBasis(yearPeriod(2025), today)).toBe('Actual, 2025');
  });
  it('says a future period has not started', () => {
    expect(actualBasis(monthPeriod('2027-01'), today)).toBe('Not started yet');
  });
  it('says January with spaces, and one day on the first (QA 2026-12-18)', () => {
    expect(actualBasis(monthPeriod('2027-01'), '2027-01-05')).toBe('Actual, Jan 1–5 (so far)');
    expect(actualBasis(monthPeriod('2027-01'), '2027-01-01')).toBe('Actual, Jan 1 (so far)');
    expect(actualBasis(yearPeriod(2027), '2027-01-01')).toBe('Actual, Jan 1 (year to date)');
    expect(actualBasis(monthPeriod('2027-01'), '2027-02-01')).toBe('Actual, January 2027');
  });
});
