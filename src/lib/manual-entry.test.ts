import { describe, expect, it } from 'vitest';
import { AMOUNT_TOO_BIG, amountTooBig, MAX_AMOUNT_CENTS } from './amount-limit';
import { addedByLine, entryAmountProblem, entryDateProblem, isFutureDate, LARGE_ENTRY_CENTS, roundsAmount, splitEntered, toCents } from './manual-entry';

describe('hand-entered transactions (bug #22)', () => {
  it('says who added it and when', () => {
    const at = new Date('2026-12-03T09:41:00Z');
    expect(addedByLine('Alex Salian', at, 'America/Chicago')).toBe('Added by Alex on Dec 3, 2026');
    expect(addedByLine(null, at, 'America/Chicago')).toBe('Added by hand on Dec 3, 2026');
    expect(addedByLine('  ', '2026-12-03T09:41:00Z', 'UTC')).toBe('Added by hand on Dec 3, 2026');
  });

  it('puts hand-entered rows apart from the rest, keeping order', () => {
    const rows = [
      { id: 1, source: 'plaid' },
      { id: 2, source: 'manual' },
      { id: 3, source: 'report' },
      { id: 4, source: 'manual' },
    ];
    const { entered, others } = splitEntered(rows);
    expect(entered.map((r) => r.id)).toEqual([2, 4]);
    expect(others.map((r) => r.id)).toEqual([1, 3]);
  });
});

describe('reading a typed amount (QA 2026-12-17 #8)', () => {
  it('rounds half up to the cent from the typed digits', () => {
    expect(toCents('1.005')).toBe(101);
    expect(toCents('1.004')).toBe(100);
    expect(toCents('1.0049')).toBe(100);
    expect(toCents('0.015')).toBe(2);
    expect(toCents('2.675')).toBe(268);
    expect(toCents('19.999')).toBe(2000);
    expect(toCents('.5')).toBe(50);
    expect(toCents('7.')).toBe(700);
  });

  it('reads dollar signs, commas and spaces', () => {
    expect(toCents('$4,250.00')).toBe(425000);
    expect(toCents(' 1 000 000 ')).toBe(100000000);
    expect(toCents('$1,000,000.00')).toBe(100000000);
    expect(toCents('007.10')).toBe(710);
  });

  it('refuses what is not an amount', () => {
    for (const bad of ['', '.', 'abc', '1.2.3', '-5', '1e5', '12a', '99999999999999']) expect(toCents(bad)).toBeNull();
  });

  it('says when the saved amount differs from what was typed', () => {
    expect(roundsAmount('1.005')).toBe(true);
    expect(roundsAmount('1.000')).toBe(false);
    expect(roundsAmount('1.50')).toBe(false);
    expect(roundsAmount('12')).toBe(false);
  });
});

describe('checking a typed date (QA 2026-12-17 #8)', () => {
  it('refuses a date more than a year ahead or before 1970', () => {
    expect(entryDateProblem('2026-12-17', '2026-12-17')).toBeNull();
    expect(entryDateProblem('2027-12-17', '2026-12-17')).toBeNull();
    expect(entryDateProblem('2027-12-19', '2026-12-17')).toMatch(/more than a year away/);
    expect(entryDateProblem('2099-12-01', '2026-12-17')).toMatch(/more than a year away/);
    expect(entryDateProblem('1969-12-31', '2026-12-17')).toMatch(/too far in the past/);
    expect(entryDateProblem('2026-02-30x', '2026-12-17')).toBe('Pick a date');
    expect(entryDateProblem('', '2026-12-17')).toBe('Pick a date');
  });

  it('notes a date in the future', () => {
    expect(isFutureDate('2026-12-18', '2026-12-17')).toBe(true);
    expect(isFutureDate('2026-12-17', '2026-12-17')).toBe(false);
    expect(isFutureDate('', '2026-12-17')).toBe(false);
  });
});

describe('the hard limit on a typed amount (polish 2026-12-18 A1)', () => {
  it('takes $100,000,000.00 and refuses a cent more, in plain words', () => {
    expect(MAX_AMOUNT_CENTS).toBe(10_000_000_000);
    expect(entryAmountProblem('100000000')).toBeNull();
    expect(entryAmountProblem('$100,000,000.00')).toBeNull();
    expect(entryAmountProblem('100000000.01')).toBe('Amount must be $100,000,000 or less.');
    expect(entryAmountProblem('$999,999,999,999')).toBe(AMOUNT_TOO_BIG);
    // Too many digits to read exactly is over the limit too, not "Enter the amount".
    expect(entryAmountProblem('99999999999999')).toBe(AMOUNT_TOO_BIG);
    expect(amountTooBig(-100_000_000_01)).toBe(true);
    expect(amountTooBig(-100_000_000_00)).toBe(false);
  });

  it('still asks for an amount when there is none', () => {
    for (const bad of ['', '0', '0.00', 'abc', '-5']) expect(entryAmountProblem(bad)).toBe('Enter the amount');
  });

  it('keeps the "Save $150,000.00?" question for large amounts under the limit', () => {
    // The question is asked from $100,000 (unchanged); the limit is far above it.
    expect(LARGE_ENTRY_CENTS).toBe(100_000_00);
    const cents = toCents('150000')!;
    expect(entryAmountProblem('150000')).toBeNull();
    expect(cents >= LARGE_ENTRY_CENTS).toBe(true);
    expect(LARGE_ENTRY_CENTS < MAX_AMOUNT_CENTS).toBe(true);
  });
});
