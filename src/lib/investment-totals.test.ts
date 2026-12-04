import { describe, expect, it } from 'vitest';
import { investmentTotals } from './investment-totals';
import { netWorthOf } from './net-worth';

describe('investmentTotals', () => {
  it('counts gain on holdings with a cost, plus accounts with a typed-in cost and no holdings', () => {
    const t = investmentTotals(
      [
        { id: 1, balanceCents: 150_000, costBasisCents: null },
        { id: 2, balanceCents: 50_000, costBasisCents: 40_000 },
      ],
      [
        { accountId: 1, valueCents: 100_000, costBasisCents: 80_000, isCash: false },
        { accountId: 1, valueCents: 50_000, costBasisCents: 50_000, isCash: true },
        { accountId: 1, valueCents: 0, costBasisCents: null, isCash: false },
      ],
    );
    expect(t).toEqual({ valueCents: 200_000, costCents: 120_000, gainCents: 30_000, hasCost: true });
  });

  it('has no cost when nothing has one', () => {
    expect(investmentTotals([{ id: 1, balanceCents: 5, costBasisCents: null }], []).hasCost).toBe(false);
  });
});

describe('netWorthOf', () => {
  it('leaves out hidden accounts; debts are negative', () => {
    expect(
      netWorthOf([
        { hidden: false, balanceCents: 1000 },
        { hidden: false, balanceCents: -300 },
        { hidden: true, balanceCents: 99_999 },
      ]),
    ).toEqual({ netWorthCents: 700, assetsCents: 1000, debtsCents: -300 });
  });
});
