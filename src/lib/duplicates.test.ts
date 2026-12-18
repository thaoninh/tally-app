import { describe, expect, it } from 'vitest';
import { duplicateIds, duplicatePairs, isLikelyDuplicate, similarDescription } from './duplicates';

const row = (id: number, over: Partial<{ accountId: number; date: string; amountCents: number; name: string; merchant: string | null }> = {}) => ({
  id,
  accountId: 1,
  date: '2026-12-10',
  amountCents: -2550,
  name: 'Farmers market',
  merchant: null,
  ...over,
});

describe('likely duplicates (QA 2026-12-17 #18)', () => {
  it('compares descriptions loosely', () => {
    expect(similarDescription('Farmers market', 'FARMERS MARKET')).toBe(true);
    expect(similarDescription('Farmers market #12', 'farmers market')).toBe(true);
    expect(similarDescription('Farmers market', 'Farmers market downtown')).toBe(true);
    expect(similarDescription('Starbucks Store 123', 'STARBUCKS STORE 456')).toBe(true);
    expect(similarDescription('Farmers market', 'Babysitter')).toBe(false);
    expect(similarDescription('Amazon', 'Amazon Prime Video subscription fee')).toBe(true);
    expect(similarDescription('AB', 'AB CD EF GH')).toBe(false);
  });

  it('needs the same account and amount, a day apart at most', () => {
    expect(isLikelyDuplicate(row(1), row(2, { date: '2026-12-11' }))).toBe(true);
    expect(isLikelyDuplicate(row(1), row(2, { date: '2026-12-12' }))).toBe(false);
    expect(isLikelyDuplicate(row(1), row(2, { accountId: 2 }))).toBe(false);
    expect(isLikelyDuplicate(row(1), row(2, { amountCents: 2550 }))).toBe(false);
    expect(isLikelyDuplicate(row(1), row(2, { name: 'Babysitter' }))).toBe(false);
    // A cleaner merchant name counts too.
    expect(isLikelyDuplicate(row(1, { name: 'SQ *FARMERS MKT 0012', merchant: 'Farmers market' }), row(2))).toBe(true);
  });

  it('lists each pair once, newest first, across month ends', () => {
    const rows = [
      row(1),
      row(2, { date: '2026-12-11' }),
      row(3, { date: '2026-11-30', amountCents: -999, name: 'Gas' }),
      row(4, { date: '2026-12-01', amountCents: -999, name: 'GAS' }),
      row(5, { date: '2026-12-20' }),
      row(6, { amountCents: 0 }),
      row(7, { amountCents: 0 }),
    ];
    expect(duplicatePairs(rows).map(([a, b]) => [a.id, b.id])).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(duplicateIds(rows)).toEqual([1, 2, 3, 4]);
    expect(duplicateIds([])).toEqual([]);
  });
});
