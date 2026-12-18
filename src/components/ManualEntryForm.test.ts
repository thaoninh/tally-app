import { describe, expect, it } from 'vitest';
import type { CategoryRow } from '@/server/data';
import type { ManualEntryAccount } from '@/server/manual-transactions';
import { defaultEntryAccount, entryAccountLabel, entryCategoryGroups, toCents } from '@/lib/manual-entry';

describe('manual entry form (bug #29)', () => {
  it('reads amounts as cents', () => {
    expect(toCents('4,123.45')).toBe(412345);
    expect(toCents('$25')).toBe(2500);
    expect(toCents('0.1')).toBe(10);
    expect(toCents('')).toBeNull();
    expect(toCents('12abc')).toBeNull();
  });

  it('starts on the account used last, else Cash, never a checking account by type (QA 2026-12-18 B7)', () => {
    const accounts = [
      { id: 3, name: 'Platinum', mask: '1002', institutionName: 'Amex', type: 'credit_card', lastIncomeAt: null, lastExpenseAt: null },
      { id: 4, name: 'Rewards Checking', mask: '2684', institutionName: 'Amex', type: 'checking', lastIncomeAt: null, lastExpenseAt: null },
      { id: 0, name: 'Cash', mask: null, institutionName: null, type: 'other', lastIncomeAt: null, lastExpenseAt: null },
    ] as ManualEntryAccount[];
    // Nothing added by hand yet: Cash for both, not Rewards Checking.
    expect(defaultEntryAccount(accounts, 'income')).toBe(0);
    expect(defaultEntryAccount(accounts, 'expense')).toBe(0);
    // Income last went into Rewards Checking (and earlier into Platinum): it starts there; spending still Cash.
    const used = accounts.map((a) =>
      a.id === 4 ? { ...a, lastIncomeAt: '2026-12-10T15:00:00.000Z' } : a.id === 3 ? { ...a, lastIncomeAt: '2026-11-01T15:00:00.000Z' } : a,
    );
    expect(defaultEntryAccount(used, 'income')).toBe(4);
    expect(defaultEntryAccount(used, 'expense')).toBe(0);
    expect(defaultEntryAccount([], 'income')).toBeNull();
  });

  it('labels Cash as entered by hand and other accounts with bank and last 4', () => {
    expect(entryAccountLabel({ name: 'Cash', mask: null, institutionName: null })).toBe('Cash (entered by hand)');
    expect(entryAccountLabel({ name: 'Rewards Checking', mask: '2684', institutionName: 'Amex' })).toBe('Rewards Checking · Amex ••2684');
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
