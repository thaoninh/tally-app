import { describe, expect, it } from 'vitest';
import { formatHoldingSort, groupByAccount, groupByTicker, holdingHref, holdingMetrics, matchesHoldingKey, parseHoldingSort, sortHoldings, tickerKey, type GroupableHolding } from './holding-groups';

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
});
