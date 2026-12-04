import { describe, expect, it } from 'vitest';
import type { FlowRow } from '@/server/data';
import { cashFlowInsights, percentText } from './cashflow-insights';

const row = (over: Partial<FlowRow>): FlowRow => ({
  month: '2026-11',
  kind: 'expense',
  area: 'personal',
  categoryId: 1,
  accountId: 1,
  recurring: false,
  fixedCost: false,
  cents: 0,
  ...over,
});

describe('cash flow insights', () => {
  const rows = [
    row({ kind: 'income', area: 'job', categoryId: 10, cents: 800_000 }),
    row({ categoryId: 1, fixedCost: true, recurring: true, cents: 200_000 }),
    row({ categoryId: 1, cents: 50_000 }),
    row({ categoryId: 2, cents: 150_000 }),
    row({ categoryId: null, cents: 100_000 }),
  ];

  it('splits income into fixed, other spending and left over', () => {
    const i = cashFlowInsights(rows);
    expect(i).toMatchObject({ income: 800_000, spending: 500_000, leftOver: 300_000, fixed: 200_000, variable: 300_000, recurring: 200_000 });
    expect(i.fixedOfIncome).toBeCloseTo(0.25);
    expect(i.fixedOfSpending).toBeCloseTo(0.4);
    expect(i.variableOfIncome).toBeCloseTo(0.375);
    expect(i.spendingOfIncome).toBeCloseTo(0.625);
    expect(i.leftOverOfIncome).toBeCloseTo(0.375);
  });

  it('ranks categories, merging the same category across fixed and other rows', () => {
    const { categories } = cashFlowInsights(rows);
    expect(categories.map((c) => [c.categoryId, c.cents])).toEqual([
      [1, 250_000],
      [2, 150_000],
      [null, 100_000],
    ]);
    expect(categories[0]).toMatchObject({ ofSpending: 0.5 });
    expect(categories[0]!.ofIncome).toBeCloseTo(0.3125);
  });

  it('reports overspending as a negative left over', () => {
    const i = cashFlowInsights([row({ kind: 'income', area: 'job', cents: 100_000 }), row({ cents: 150_000, fixedCost: true })]);
    expect(i.leftOver).toBe(-50_000);
    expect(i.leftOverOfIncome).toBeCloseTo(-0.5);
    expect(i.fixedOfIncome).toBeCloseTo(1.5);
  });

  it('has no shares when there is nothing to divide by', () => {
    const noIncome = cashFlowInsights([row({ cents: 10_000 })]);
    expect(noIncome.fixedOfIncome).toBeNull();
    expect(noIncome.leftOverOfIncome).toBeNull();
    expect(noIncome.categories[0]?.ofIncome).toBeNull();
    const nothing = cashFlowInsights([]);
    expect(nothing.fixedOfSpending).toBeNull();
    expect(nothing.categories).toEqual([]);
  });

  it('writes percentages the way people read them', () => {
    expect(percentText(0.256)).toBe('26%');
    expect(percentText(0.002)).toBe('<1%');
    expect(percentText(0)).toBe('0%');
    expect(percentText(-0.12)).toBe('-12%');
    expect(percentText(null)).toBe('—');
  });
});
