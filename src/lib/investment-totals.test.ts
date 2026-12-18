import { describe, expect, it } from 'vitest';
import { gainBasisText, investmentTotals } from './investment-totals';
import { netWorthOf } from './net-worth';

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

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
    expect(t).toEqual({
      valueCents: 200_000,
      costCents: 120_000,
      gainCents: 30_000,
      countedValueCents: 150_000,
      hasCost: true,
      typedCostCount: 1,
      missingCostCount: 1,
      missingCostValueCents: 0,
      missingCostAccounts: 0,
      missingCostAccountValueCents: 0,
    });
  });

  it('leaves out a holding with no cost basis, and says how many and what they are worth', () => {
    const t = investmentTotals(
      [{ id: 1, balanceCents: 160_000, costBasisCents: null }],
      [
        { accountId: 1, valueCents: 100_000, costBasisCents: 90_000, isCash: false },
        { accountId: 1, valueCents: 40_000, costBasisCents: null, isCash: false },
        { accountId: 1, valueCents: 20_000, costBasisCents: null, isCash: true },
      ],
    );
    expect([t.gainCents, t.costCents, t.missingCostCount, t.missingCostValueCents]).toEqual([10_000, 90_000, 1, 40_000]);
    expect(gainBasisText(t, usd)).toBe('+11.1% on $900.00 cost · 1 holding worth $400.00 has no cost basis and is left out');
  });

  it('keeps the gain on one definition when holdings lose their cost basis on a refresh (QA 2026-12-18)', () => {
    const accounts = [{ id: 1, balanceCents: 927_096_00, costBasisCents: null }];
    const known = [
      { accountId: 1, valueCents: 541_275_00, costBasisCents: 538_047_00, isCash: false },
      { accountId: 1, valueCents: 385_821_00, costBasisCents: 472_700_00, isCash: false },
    ];
    const before = investmentTotals(accounts, known);
    expect(before.gainCents).toBe(-83_651_00);
    // Next refresh the brokerage sends no cost for the second one: the gain turns positive, but the
    // label says what's left out, so the change isn't silent.
    const after = investmentTotals(accounts, [known[0]!, { ...known[1]!, costBasisCents: null }]);
    expect(after.gainCents).toBe(3_228_00);
    expect(gainBasisText(after, usd)).toBe('+0.6% on $538047.00 cost · 1 holding worth $385821.00 has no cost basis and is left out');
  });

  it('counts a typed-in cost for an account the brokerage sends holdings for but no cost, so listing them changes nothing', () => {
    const account = { id: 1, balanceCents: 50_000, costBasisCents: 40_000 };
    const without = investmentTotals([account], []);
    const withHoldings = investmentTotals(
      [account],
      [
        { accountId: 1, valueCents: 30_000, costBasisCents: null, isCash: false },
        { accountId: 1, valueCents: 20_000, costBasisCents: null, isCash: false },
      ],
    );
    expect(withHoldings.gainCents).toBe(without.gainCents);
    expect(withHoldings.costCents).toBe(40_000);
    expect(withHoldings.missingCostCount).toBe(0);
    // Once the brokerage sends a cost for any holding, its own costs count instead.
    const brokerage = investmentTotals([account], [{ accountId: 1, valueCents: 30_000, costBasisCents: 25_000, isCash: false }]);
    expect([brokerage.costCents, brokerage.typedCostCount]).toEqual([25_000, 0]);
  });

  it('says what the gain percentage is of, and everything it leaves out', () => {
    const base = { gainCents: 12_000, costCents: 120_000, missingCostCount: 0, missingCostValueCents: 0, missingCostAccounts: 0, missingCostAccountValueCents: 0 };
    expect(gainBasisText(base, usd)).toBe('+10.0% on $1200.00 cost');
    expect(gainBasisText({ ...base, gainCents: -6_000, missingCostCount: 4, missingCostValueCents: 50_000 }, usd)).toBe(
      '-5.0% on $1200.00 cost · 4 holdings worth $500.00 have no cost basis and are left out',
    );
    expect(gainBasisText({ ...base, missingCostAccounts: 1, missingCostAccountValueCents: 7_000 }, usd)).toBe(
      '+10.0% on $1200.00 cost · 1 account worth $70.00 has no holdings or cost and is left out',
    );
    expect(gainBasisText({ ...base, costCents: 0, gainCents: 0, missingCostCount: 3, missingCostValueCents: 900 }, usd)).toBe(
      'No cost basis · 3 holdings worth $9.00 have no cost basis and are left out',
    );
  });

  it('has no cost when nothing has one, and says the account is left out', () => {
    const t = investmentTotals([{ id: 1, balanceCents: 5, costBasisCents: null }], []);
    expect(t.hasCost).toBe(false);
    expect([t.missingCostAccounts, t.missingCostAccountValueCents]).toEqual([1, 5]);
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
