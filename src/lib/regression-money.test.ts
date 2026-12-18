import { describe, expect, it } from 'vitest';
import { incomeDates, monthlyCents, monthlyTotal, PER_YEAR } from './income';
import { LARGE_ENTRY_CENTS, toCents } from './manual-entry';

/**
 * Money-math edge cases QA re-checks by hand (QA 2026-12-18, D2) that lib/income.test.ts and
 * lib/manual-entry.test.ts don't already pin down.
 */

describe('income per month: the one convention (monthlyCents / monthlyTotal)', () => {
  it('uses ×26/12, ×2, ×52/12 and ×1, never "two paychecks a month" for every 2 weeks', () => {
    // $2,000 every 2 weeks is $4,333.33 a month, not $4,000.
    expect(monthlyCents(200_000, 'biweekly')).toBe(433_333);
    expect(monthlyCents(200_000, 'semimonthly')).toBe(400_000);
    expect(monthlyCents(200_000, 'weekly')).toBe(866_667); // 8,666.666… rounds up
    expect(monthlyCents(200_000, 'monthly')).toBe(200_000);
    expect(PER_YEAR).toMatchObject({ weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 });
  });

  it('rounds half a cent up, per source', () => {
    expect(monthlyCents(3, 'biweekly')).toBe(7); // 6.5
    expect(monthlyCents(18, 'yearly')).toBe(2); // 1.5
    expect(monthlyCents(1, 'weekly')).toBe(4); // 4.333…
    expect(monthlyCents(2, 'quarterly')).toBe(1); // 0.666…
  });

  it('rounds each line, then adds (the page total equals the sum of the lines shown)', () => {
    const lines = [
      { amountCents: 1, frequency: 'biweekly' as const },
      { amountCents: 1, frequency: 'biweekly' as const },
      { amountCents: 1, frequency: 'biweekly' as const },
    ];
    // Each line shows $0.02, so the total is $0.06, not round(3 × 2.1666…) = $0.07.
    expect(lines.map((l) => monthlyCents(l.amountCents, l.frequency))).toEqual([2, 2, 2]);
    expect(monthlyTotal(lines)).toBe(6);
    const mixed = [
      { amountCents: 312_345, frequency: 'biweekly' as const },
      { amountCents: 250_050, frequency: 'semimonthly' as const },
      { amountCents: 12_345, frequency: 'weekly' as const },
      { amountCents: 99_999, frequency: 'monthly' as const },
    ];
    expect(monthlyTotal(mixed)).toBe(676_748 + 500_100 + 53_495 + 99_999);
    expect(monthlyTotal([])).toBe(0);
  });

  it('stays exact (an integer) for large amounts', () => {
    const big = monthlyCents(99_999_999_99, 'biweekly');
    expect(Number.isInteger(big)).toBe(true);
    expect(big).toBe(21_666_666_665); // 21,666,666,664.5 rounds up
  });

  it('52 weeks of the schedule hold 26, 52 and 24 deposits; a 27-payday year still counts ×26/12', () => {
    const weeks52 = { from: '2027-01-01', to: '2027-12-30' };
    expect(incomeDates({ frequency: 'biweekly', startDate: '2027-01-01', endDate: null }, weeks52.from, weeks52.to)).toHaveLength(26);
    expect(incomeDates({ frequency: 'weekly', startDate: '2027-01-01', endDate: null }, weeks52.from, weeks52.to)).toHaveLength(52);
    expect(incomeDates({ frequency: 'semimonthly', startDate: '2027-01-15', endDate: null }, '2027-01-01', '2027-12-31')).toHaveLength(24);
    // Paid every other Friday from Jan 1, 2027 has 27 paydays that calendar year (Dec 31 too) …
    expect(incomeDates({ frequency: 'biweekly', startDate: '2027-01-01', endDate: null }, '2027-01-01', '2027-12-31')).toHaveLength(27);
    // … but the monthly figure is the steady 26-a-year one.
    expect(monthlyCents(120_000, 'biweekly')).toBe(260_000);
  });
});

describe('the "are you sure?" amount for a hand entry', () => {
  it('starts at $100,000.00, read from the typed digits', () => {
    expect(LARGE_ENTRY_CENTS).toBe(10_000_000);
    expect(toCents('100,000')! >= LARGE_ENTRY_CENTS).toBe(true);
    expect(toCents('$100000.00')! >= LARGE_ENTRY_CENTS).toBe(true);
    expect(toCents('99,999.99')! >= LARGE_ENTRY_CENTS).toBe(false);
    // 99,999.995 rounds half up to $100,000.00, so it asks too.
    expect(toCents('99,999.995')).toBe(LARGE_ENTRY_CENTS);
    // A slip of the decimal point: 1005 instead of 10.05.
    expect(toCents('1005')).toBe(100_500);
    expect(toCents('10.05')).toBe(1_005);
  });
});
