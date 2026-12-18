import { describe, expect, it } from 'vitest';
import { formatHoldingSort, groupByAccount, holdingSortSaved, holdingSortState, tapHoldingSort, nextHoldingSort, sortCaption, groupByTicker, holdingHref, holdingMetrics, matchesHoldingKey, parseHoldingSort, sortHoldings, tickerKey, type GroupableHolding } from './holding-groups';

const h = (over: Partial<GroupableHolding>): GroupableHolding => ({
  accountId: 1,
  accountName: 'Brokerage',
  institutionName: 'Schwab',
  securityId: 1,
  ticker: 'NOW',
  name: 'ServiceNow',
  isCash: false,
  quantity: 1,
  price: 100,
  valueCents: 10_000,
  costBasisCents: 8_000,
  ...over,
});

describe('groupByTicker', () => {
  it('adds up one ticker held in several accounts', () => {
    const groups = groupByTicker([
      h({ accountId: 1, quantity: 2, valueCents: 20_000, costBasisCents: 16_000 }),
      h({ accountId: 2, institutionName: 'Fidelity', securityId: 9, ticker: 'now', quantity: 3, valueCents: 30_000, costBasisCents: 36_000 }),
      h({ accountId: 2, securityId: 3, ticker: 'VTI', name: 'Vanguard Total', quantity: 1, valueCents: 25_000, costBasisCents: 20_000 }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(['NOW', 'VTI']);
    const now = groups[0]!;
    expect(now.quantity).toBe(5);
    expect(now.valueCents).toBe(50_000);
    expect(now.costCents).toBe(52_000);
    expect(now.gainCents).toBe(-2_000);
    expect(now.avgCost).toBeCloseTo(104);
    expect(now.positions.map((p) => p.accountId)).toEqual([2, 1]);
  });

  it('leaves out positions without a cost from the gain and flags them', () => {
    const [g] = groupByTicker([h({ costBasisCents: null }), h({ accountId: 2, valueCents: 12_000, costBasisCents: 10_000 })]);
    expect(g!.gainCents).toBe(2_000);
    expect(g!.missingCost).toBe(true);
    const [none] = groupByTicker([h({ costBasisCents: null })]);
    expect(none!.gainCents).toBeNull();
    expect(none!.missingCost).toBe(false);
  });
});

describe('tickerKey', () => {
  it('falls back to the name, and puts tickerless cash together', () => {
    expect(tickerKey({ ticker: null, name: ' Fund A ', isCash: false })).toBe('name:fund a');
    expect(tickerKey({ ticker: null, name: 'Sweep', isCash: true })).toBe('CASH');
  });
});

describe('groupByAccount', () => {
  it('totals each account, largest first', () => {
    const groups = groupByAccount([
      h({ accountId: 1, valueCents: 5_000, costBasisCents: 4_000 }),
      h({ accountId: 2, valueCents: 30_000, costBasisCents: 35_000 }),
      h({ accountId: 1, securityId: 2, ticker: null, isCash: true, valueCents: 1_000, costBasisCents: null }),
    ]);
    expect(groups.map((g) => [g.accountId, g.valueCents, g.gainCents])).toEqual([
      [2, 30_000, -5_000],
      [1, 6_000, 1_000],
    ]);
    expect(groups[1]!.missingCost).toBe(false);
  });
});

describe('sorting', () => {
  const rows = [
    h({ securityId: 1, ticker: 'AAA', valueCents: 10_000, costBasisCents: 5_000 }), // +5,000, +100%
    h({ securityId: 2, ticker: 'BBB', valueCents: 50_000, costBasisCents: 45_000 }), // +5,000... tie on $ with AAA
    h({ securityId: 3, ticker: 'CCC', valueCents: 20_000, costBasisCents: 30_000 }), // -10,000
    h({ securityId: 4, ticker: null, name: 'Cash', isCash: true, valueCents: 99_000, costBasisCents: null }),
  ];
  const order = (sort: Parameters<typeof sortHoldings>[1]) => sortHoldings(rows, sort, (r) => holdingMetrics(r)).map((r) => r.ticker ?? 'cash');

  it('sorts by value, gain and gain %, with no-gain rows last either way', () => {
    expect(order({ key: 'value', dir: 'desc' })).toEqual(['cash', 'BBB', 'CCC', 'AAA']);
    expect(order({ key: 'value', dir: 'asc' })).toEqual(['AAA', 'CCC', 'BBB', 'cash']);
    expect(order({ key: 'gain', dir: 'desc' })).toEqual(['BBB', 'AAA', 'CCC', 'cash']);
    expect(order({ key: 'gain', dir: 'asc' })).toEqual(['CCC', 'BBB', 'AAA', 'cash']);
    expect(order({ key: 'gainPct', dir: 'desc' })).toEqual(['AAA', 'BBB', 'CCC', 'cash']);
  });

  it('sorts by name', () => {
    expect(order({ key: 'name', dir: 'asc' })).toEqual(['AAA', 'BBB', 'cash', 'CCC']);
    expect(order({ key: 'name', dir: 'desc' })).toEqual(['CCC', 'cash', 'BBB', 'AAA']);
  });

  it('sorts ticker groups by their combined gain', () => {
    const groups = groupByTicker([
      h({ accountId: 1, ticker: 'NOW', valueCents: 10_000, costBasisCents: 12_000 }),
      h({ accountId: 2, ticker: 'NOW', valueCents: 10_000, costBasisCents: 4_000 }),
      h({ accountId: 1, securityId: 2, ticker: 'VTI', valueCents: 30_000, costBasisCents: 28_000 }),
    ]);
    const sorted = sortHoldings(groups, { key: 'gain', dir: 'desc' }, (g) => ({ ...g, name: g.key }));
    expect(sorted.map((g) => [g.key, g.gainCents])).toEqual([
      ['NOW', 4_000],
      ['VTI', 2_000],
    ]);
  });

  it('sorts by gain $ across accounts with blanks last, and inside each account too (QA 2026-12-18)', () => {
    const rows2 = [
      h({ accountId: 1, accountName: 'Big', securityId: 1, ticker: 'BIG', valueCents: 90_000, costBasisCents: 89_000 }), // +1,000
      h({ accountId: 1, accountName: 'Big', securityId: 2, ticker: null, name: 'Cash', isCash: true, valueCents: 50_000, costBasisCents: null }),
      h({ accountId: 1, accountName: 'Big', securityId: 3, ticker: 'NOC', valueCents: 40_000, costBasisCents: null }),
      h({ accountId: 1, accountName: 'Big', securityId: 4, ticker: 'WIN', valueCents: 10_000, costBasisCents: 2_000 }), // +8,000
      h({ accountId: 2, accountName: 'Small', securityId: 5, ticker: 'SML', valueCents: 30_000, costBasisCents: 10_000 }), // +20,000
      h({ accountId: 3, accountName: 'None', securityId: 6, ticker: 'NIL', valueCents: 99_000, costBasisCents: null }),
    ];
    const sort = { key: 'gain', dir: 'desc' } as const;
    // Every holding in one order (By ticker): blanks last, largest value first among them.
    const flat = sortHoldings(groupByTicker(rows2), sort, (g) => ({ ...g, name: g.key }));
    expect(flat.map((g) => g.key)).toEqual(['SML', 'WIN', 'BIG', 'NIL', 'CASH', 'NOC']);
    // By account: accounts by their gain, an account with no gain last; each one's holdings the same way.
    const groups = sortHoldings(groupByAccount(rows2), sort, (g) => ({ ...g, name: g.accountName }));
    expect(groups.map((g) => g.accountName)).toEqual(['Small', 'Big', 'None']);
    expect(sortHoldings(groups[1]!.holdings, sort, (r) => holdingMetrics(r)).map((r) => r.ticker ?? 'cash')).toEqual(['WIN', 'BIG', 'cash', 'NOC']);
  });

  it('taps: a new sort starts in its usual direction, the chosen one reverses, and the caption says which', () => {
    expect(nextHoldingSort({ key: 'value', dir: 'desc' }, 'gain')).toEqual({ key: 'gain', dir: 'desc' });
    expect(nextHoldingSort({ key: 'gain', dir: 'desc' }, 'gain')).toEqual({ key: 'gain', dir: 'asc' });
    expect(nextHoldingSort({ key: 'gain', dir: 'asc' }, 'name')).toEqual({ key: 'name', dir: 'asc' });
    expect(sortCaption({ key: 'gain', dir: 'desc' }, 'ticker')).toBe('By gain $, largest first. No gain (no cost basis, or cash) goes last.');
    expect(sortCaption({ key: 'name', dir: 'asc' }, 'single')).toBe('By name, A to Z.');
    expect(sortCaption({ key: 'gainPct', dir: 'asc' }, 'account')).toBe(
      'Accounts by gain %, smallest first, and the holdings inside each the same way. No gain (no cost basis, or cash) goes last. By ticker lists every holding in one order.',
    );
  });

  it('reads the saved preference and falls back to largest value first', () => {
    expect(parseHoldingSort('gainPct:asc')).toEqual({ key: 'gainPct', dir: 'asc' });
    expect(parseHoldingSort(null)).toEqual({ key: 'value', dir: 'desc' });
    expect(parseHoldingSort('bogus:up')).toEqual({ key: 'value', dir: 'desc' });
    expect(formatHoldingSort({ key: 'name', dir: 'asc' })).toBe('name:asc');
  });
});

describe('holding detail links', () => {
  it('links by ticker key, keeping the account to go back to', () => {
    expect(holdingHref('VTI')).toBe('/investments/holding/VTI');
    expect(holdingHref('name:fidelity 500 index', 16)).toBe('/investments/holding/name%3Afidelity%20500%20index?from=16');
  });

  it('matches a holding by ticker key, any case, or by its price symbol', () => {
    const brk = { ticker: 'BRK.B', name: 'Berkshire', isCash: false };
    expect(matchesHoldingKey(brk, 'BRK.B', 'BRK-B')).toBe(true);
    expect(matchesHoldingKey(brk, 'brk-b', 'BRK-B')).toBe(true);
    expect(matchesHoldingKey(brk, 'VTI', 'BRK-B')).toBe(false);
    expect(matchesHoldingKey({ ticker: null, name: 'Stable Value Fund', isCash: false }, 'name:stable value fund', null)).toBe(true);
    expect(matchesHoldingKey({ ticker: null, name: 'Cash', isCash: true }, 'CASH', null)).toBe(true);
  });

  it('puts blank gains last in Gain order, even when a value is missing (NaN) or a cost is undefined', () => {
    const items = [
      { name: 'a', valueCents: 1000, gainCents: null, costCents: 0 },
      { name: 'b', valueCents: 500, gainCents: 200, costCents: 300 },
      { name: 'c', valueCents: Number.NaN, gainCents: Number.NaN, costCents: 100 },
      { name: 'd', valueCents: 900, gainCents: -50, costCents: 950 },
      { name: 'e', valueCents: 50, gainCents: null, costCents: 0 },
      { name: 'f', valueCents: 700, gainCents: 400, costCents: 300 },
    ];
    const order = (dir: 'asc' | 'desc', key: 'gain' | 'gainPct' = 'gain') => sortHoldings(items, { key, dir }, (x) => x).map((x) => x.name).join('');
    expect(order('desc')).toBe('fbdaec');
    expect(order('asc')).toBe('dbfaec');
    expect(order('desc', 'gainPct')).toBe('fbdaec');
    // A holding with no cost at all (undefined) has no gain, rather than NaN.
    const h = { accountId: 1, accountName: 'A', institutionName: null, securityId: 1, ticker: 'X', name: 'X', isCash: false, quantity: 1, price: 1, valueCents: 100, costBasisCents: undefined as unknown as null };
    expect(holdingMetrics(h).gainCents).toBeNull();
  });
});

describe('the holdings sort on screen (polish 2026-12-18)', () => {
  const gain = { key: 'gain', dir: 'desc' } as const;
  const value = { key: 'value', dir: 'desc' } as const;

  it('re-orders as soon as a sort is tapped, before the save comes back', () => {
    const tapped = tapHoldingSort(holdingSortState(gain), 'value');
    expect(tapped).toEqual({ shown: value, saved: gain });
    expect(holdingSortSaved(tapped, value, true)).toEqual({ shown: value, saved: value });
  });

  it('goes back to the last saved sort when the save fails', () => {
    const tapped = tapHoldingSort(holdingSortState(value), 'gain');
    expect(holdingSortSaved(tapped, gain, false)).toEqual({ shown: value, saved: value });
  });

  it('keeps a later tap when an earlier save fails', () => {
    let s = tapHoldingSort(holdingSortState(value), 'gain');
    s = tapHoldingSort(s, 'name');
    s = holdingSortSaved(s, gain, false);
    expect(s.shown).toEqual({ key: 'name', dir: 'asc' });
    s = holdingSortSaved(s, { key: 'name', dir: 'asc' }, true);
    expect(s).toEqual({ shown: { key: 'name', dir: 'asc' }, saved: { key: 'name', dir: 'asc' } });
  });
});
