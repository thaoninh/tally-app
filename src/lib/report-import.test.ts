import { describe, expect, it } from 'vitest';
import { accountTypeGuess, categoryNameFor, maskOf, matchRows, parseCsv, readReport, sameMask, unmappedCategories } from './report-import';

const HEADER = 'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id';

describe('reading an export', () => {
  it('handles quoted commas, doubled quotes and line breaks', () => {
    expect(parseCsv('a,"b, c","say ""hi""","line\nbreak"\r\nx,y,,z\n')).toEqual([
      ['a', 'b, c', 'say "hi"', 'line\nbreak'],
      ['x', 'y', '', 'z'],
    ]);
  });

  it('reads rows into cents and skips what it cannot read', () => {
    const text = [
      HEADER,
      '2026-11-13,Costco,Groceries,Platinum Card® (...1002),"COSTCO, HOUSTON","eggs\nmilk",-123.45,,Shared,false,,,false,111',
      '2026-11-14,Pay,Paychecks,Rewards Checking (...2684),ACME PAYROLL,,"3,250.00",Rental,Shared,false,,,true,222',
      'not a date,x,y,z,,,1,,,,,,,333',
    ].join('\n');
    const { rows, unreadable } = readReport(text);
    expect(unreadable).toBe(1);
    expect(rows.map((r) => [r.importId, r.amountCents, r.pending, r.notes])).toEqual([
      ['111', -12345, false, 'eggs\nmilk'],
      ['222', 325000, true, ''],
    ]);
    expect(() => readReport('Date,Amount\n2026-01-01,1')).toThrow(/Merchant/);
  });

  it('finds the account number and type', () => {
    expect(maskOf('Platinum Card® (...1002)')).toBe('1002');
    expect(maskOf('JANE DOE (...400000******1234)')).toBe('1234');
    expect(maskOf('Investor Checking ...496 (....496)')).toBe('496');
    expect(maskOf('Alkaid Dr')).toBeNull();
    expect(sameMask('8496', '496')).toBe(true);
    expect(sameMask('1002', '1003')).toBe(false);
    expect(sameMask(null, '1002')).toBe(false);
    expect(accountTypeGuess('Platinum Card® (...1002)')).toBe('credit_card');
    expect(accountTypeGuess('Rewards Checking (...2684)')).toBe('checking');
    expect(accountTypeGuess('360 Performance Savings (...0234)')).toBe('savings');
  });

  it('maps categories, leaving card purchases filed as payments for Review', () => {
    expect(categoryNameFor({ category: 'Dining Out', amountCents: -500 }, 'credit_card')).toBe('Restaurants');
    expect(categoryNameFor({ category: 'Credit Card Payment', amountCents: 13205 }, 'credit_card')).toBe('Credit card payment');
    expect(categoryNameFor({ category: 'Credit Card Payment', amountCents: -7877 }, 'credit_card')).toBeNull();
    expect(categoryNameFor({ category: 'Credit Card Payment', amountCents: -60000 }, 'checking')).toBe('Credit card payment');
    expect(categoryNameFor({ category: 'Something new', amountCents: -1 }, 'checking')).toBeNull();
    expect(unmappedCategories([{ category: 'Other' }, { category: 'Other' }, { category: 'Groceries' }, { category: 'Brand new' }])).toEqual([
      { category: 'Other', count: 2 },
      { category: 'Brand new', count: 1 },
    ]);
  });
});

describe('matching against what Tally has', () => {
  it('matches the same amount within two days, each transaction once', () => {
    const rows = [
      { id: 'a', date: '2026-03-01', amountCents: -1000 },
      { id: 'b', date: '2026-03-01', amountCents: -1000 },
      { id: 'c', date: '2026-03-10', amountCents: -2500 },
      { id: 'd', date: '2026-03-20', amountCents: -999 },
    ];
    const existing = [
      { id: 1, date: '2026-03-02', amountCents: -1000 },
      { id: 2, date: '2026-03-13', amountCents: -2500 }, // three days off
      { id: 3, date: '2026-03-20', amountCents: -1000 }, // wrong amount for d
    ];
    const { matched, missing } = matchRows(rows, existing);
    expect(matched.map((m) => [m.row.id, m.id])).toEqual([['a', 1]]);
    expect(missing.map((r) => r.id)).toEqual(['b', 'c', 'd']);
  });

  it('prefers the closest date', () => {
    const { matched } = matchRows([{ date: '2026-05-05', amountCents: 500 }], [
      { id: 1, date: '2026-05-03', amountCents: 500 },
      { id: 2, date: '2026-05-06', amountCents: 500 },
    ]);
    expect(matched[0]!.id).toBe(2);
  });
});
