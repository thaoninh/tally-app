import { describe, expect, it } from 'vitest';
import { clearFilters, hasFilters, moneyView, NOT_IN_MONEY_IN, parseSort, searchToApply, sortsByDate, syncedSearch, VIEWS, viewTotal } from './transaction-views';

describe('Transactions views (QA 2026-12-18)', () => {
  it('Money out lists only money that left, Money in only money that came in, refunds apart (B2)', () => {
    expect(moneyView('expense')).toEqual({ kind: 'expense', direction: 'out' });
    expect(moneyView('income')).toEqual({ kind: 'income', direction: 'in' });
    expect(moneyView('refunds')).toEqual({ kind: 'expense', direction: 'in' });
    expect(moneyView('recurring')).toBeNull();
    expect(moneyView(undefined)).toBeNull();
    expect(VIEWS.map((v) => v.label)).toContain('Refunds');
  });

  it('reads the sort, newest first by default, with day headings only for date sorts (B7)', () => {
    expect(parseSort('largest')).toBe('largest');
    expect(parseSort('oldest')).toBe('oldest');
    expect(parseSort('bogus')).toBe('newest');
    expect(parseSort(null)).toBe('newest');
    expect(sortsByDate('newest')).toBe(true);
    expect(sortsByDate('oldest')).toBe(true);
    expect(sortsByDate('largest')).toBe(false);
    expect(sortsByDate('smallest')).toBe(false);
  });

  it('Clear filters removes every filter, search included', () => {
    const params = new URLSearchParams('q=airbnb&view=expense&account=3&category=4&period=last-30&sort=largest&limit=300');
    expect(hasFilters(params)).toBe(true);
    expect(clearFilters(params).toString()).toBe('');
    expect(hasFilters(new URLSearchParams('limit=300'))).toBe(false);
    expect(hasFilters(new URLSearchParams(''))).toBe(false);
  });

  it('applies the typed search only when it differs from what the list shows', () => {
    expect(searchToApply('air', '')).toBe('air');
    expect(searchToApply('air ', 'air')).toBeNull();
    expect(searchToApply('', 'air')).toBe('');
    expect(searchToApply('  ', '')).toBeNull();
  });

  it('keeps newer typing when the address echoes an older search, but takes an outside change', () => {
    // The box sent "air" then "airbnb"; the reply for "air" arrives late.
    expect(syncedSearch('air', 'airbnb', ['air', 'airbnb'])).toBeNull();
    expect(syncedSearch('airbnb', 'airbnb', ['airbnb'])).toBeNull();
    // A link or Clear took the search away: the stale text goes.
    expect(syncedSearch('', 'airbnb', ['airbnb'])).toBe('');
    // Back to an older search the box no longer remembers sending.
    expect(syncedSearch('air', 'airbnb', ['airbnb'])).toBe('air');
  });

  it('a money view’s total is its listed rows added up, signed (polish 2026-12-18 A5)', () => {
    expect(viewTotal([{ amountCents: 400000 }, { amountCents: 900 }])).toEqual({ count: 2, cents: 400900 });
    expect(viewTotal([{ amountCents: -80000 }, { amountCents: -1200 }])).toEqual({ count: 2, cents: -81200 });
    expect(viewTotal([])).toEqual({ count: 0, cents: 0 });
    // What came in under a spending category is the Refunds view.
    expect(moneyView(NOT_IN_MONEY_IN)).toEqual({ kind: 'expense', direction: 'in' });
  });
});
