import { describe, expect, it } from 'vitest';
import { END_BEFORE_START, endDateError, endDateStep, readIncomeForm, type IncomeFormFields } from './income-form';

const base: IncomeFormFields = {
  name: 'My paycheck',
  amount: '3,250.00',
  frequency: 'biweekly',
  startDate: '2026-12-05',
  expires: false,
  endDate: '',
  categoryId: '7',
};

describe('readIncomeForm', () => {
  it('reads a never-expiring source', () => {
    expect(readIncomeForm(base)).toEqual({
      ok: true,
      input: { name: 'My paycheck', amountCents: 325000, frequency: 'biweekly', startDate: '2026-12-05', endDate: null, categoryId: 7 },
    });
  });

  it('ignores an invalid end date left in the box once "Never expires" is picked (QA 2026-12-17)', () => {
    const before = readIncomeForm({ ...base, expires: false, endDate: '2026-01-01' });
    expect(before.ok).toBe(true);
    if (before.ok) expect(before.input.endDate).toBeNull();
    expect(readIncomeForm({ ...base, expires: false, endDate: 'garbage' }).ok).toBe(true);
  });

  it('checks the end date when it ends', () => {
    expect(readIncomeForm({ ...base, expires: true, endDate: '2026-01-01' })).toEqual({ ok: false, error: END_BEFORE_START });
    expect(readIncomeForm({ ...base, expires: true, endDate: '' })).toEqual({ ok: false, error: 'Pick the end date, or choose Never expires' });
    const same = readIncomeForm({ ...base, expires: true, endDate: '2026-12-05' });
    expect(same.ok && same.input.endDate).toBe('2026-12-05');
  });

  it('asks for a name and a positive amount', () => {
    expect(readIncomeForm({ ...base, name: '  ' })).toEqual({ ok: false, error: 'Give it a name, such as My paycheck' });
    for (const amount of ['', '0', '-5', 'abc']) {
      expect(readIncomeForm({ ...base, amount })).toEqual({ ok: false, error: 'Enter the amount of each deposit' });
    }
    const cents = readIncomeForm({ ...base, amount: '$1,000.10' });
    expect(cents.ok && cents.input.amountCents).toBe(100010);
  });

  it('leaves the category for the server to default when none is picked', () => {
    const r = readIncomeForm({ ...base, categoryId: '' });
    expect(r.ok && r.input.categoryId).toBeNull();
  });
});

describe('endDateError (the server checks the same rule)', () => {
  it('accepts never-expiring and on-or-after dates', () => {
    expect(endDateError('2026-12-05', null)).toBeNull();
    expect(endDateError('2026-12-05', '2026-12-05')).toBeNull();
    expect(endDateError('2026-12-05', '2027-06-30')).toBeNull();
  });
  it('refuses an end before the first deposit', () => {
    expect(endDateError('2026-12-05', '2026-12-04')).toBe(END_BEFORE_START);
  });
});

describe('endDateStep (the Ends box on each income row, QA 2026-12-18)', () => {
  const start = '2026-10-02';
  it('treats a cleared box as Never expires once it is left, with no error', () => {
    expect(endDateStep('', '2027-06-30', start, false)).toEqual({ kind: 'wait' });
    expect(endDateStep('', '2027-06-30', start, true)).toEqual({ kind: 'save', endDate: null });
    expect(endDateStep('', null, start, true)).toEqual({ kind: 'none' });
  });

  it('waits while a date is typed halfway, and saves the whole date', () => {
    // Chrome reports the year as it's typed: 0002, 0020, 0202, 2027.
    for (const partial of ['0002-01-15', '0020-01-15', '0202-01-15']) expect(endDateStep(partial, null, start, false)).toEqual({ kind: 'wait' });
    expect(endDateStep('2027-01-15', null, start, false)).toEqual({ kind: 'save', endDate: '2027-01-15' });
    expect(endDateStep('2027-01-15', '2027-01-15', start, true)).toEqual({ kind: 'none' });
  });

  it('only complains once the box is left', () => {
    expect(endDateStep('2026-01-15', null, start, false)).toEqual({ kind: 'wait' });
    expect(endDateStep('2026-01-15', null, start, true)).toEqual({ kind: 'error', error: END_BEFORE_START });
    expect(endDateStep('0202-01-15', null, start, true)).toEqual({ kind: 'error', error: 'Pick the end date, or clear it for Never expires' });
  });
});
