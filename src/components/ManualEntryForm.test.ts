import { describe, expect, it } from 'vitest';
import type { CategoryRow } from '@/server/data';
import type { ManualEntryAccount } from '@/server/manual-transactions';
import { defaultEntryAccount, entryCategoryGroups, toCents } from '@/lib/manual-entry';

describe('manual entry form (bug #29)', () => {
  it('reads amounts as cents', () => {
    expect(toCents('4,123.45')).toBe(412345);
    expect(toCents('$25')).toBe(2500);
    expect(toCents('0.1')).toBe(10);
    expect(toCents('')).toBeNull();
    expect(toCents('12abc')).toBeNull();
  });

  it('defaults income to a checking account and spending to Cash', () => {
    const accounts = [
      { id: 3, name: 'Platinum', mask: '1002', institutionName: 'Amex', type: 'credit_card' },
      { id: 4, name: 'Rewards Checking', mask: '2684', institutionName: 'Amex', type: 'checking' },
      { id: 0, name: 'Cash', mask: null, institutionName: null, type: 'other' },
    ] as ManualEntryAccount[];
    expect(defaultEntryAccount(accounts, 'income')).toBe(4);
    expect(defaultEntryAccount(accounts, 'expense')).toBe(0);
    expect(defaultEntryAccount([], 'income')).toBeNull();
  });

  it('lists only categories of the chosen kind, grouped by area, never property headings', () => {
    const cats = [
      { id: 1, name: 'Paycheck', emoji: '💼', kind: 'income', area: 'job', parentId: null },
      { id: 2, name: 'Groceries', emoji: '🛒', kind: 'expense', area: 'personal', parentId: null },
      { id: 3, name: 'Property 1', emoji: '🏠', kind: 'group', area: 'rental', parentId: null },
      { id: 4, name: 'Rent', emoji: '🔑', kind: 'income', area: 'rental', parentId: 3 },
    ] as CategoryRow[];
    const income = entryCategoryGroups(cats, 'income');
    expect(income.flatMap((g) => g.options.map((o) => o.label))).toEqual(['💼 Paycheck', '🔑 Property 1 · Rent']);
    expect(entryCategoryGroups(cats, 'expense').flatMap((g) => g.options.map((o) => o.id))).toEqual([2]);
  });
});
