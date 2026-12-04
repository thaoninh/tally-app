import { describe, expect, it } from 'vitest';
import { dollarsToCents } from '@/components/CostBasisForm';
import { listAccounts } from './data';
import { createFakePlaid } from './fake-plaid';
import { setAccountCostBasis } from './mutations';
import { connectItem } from './sync';
import { testDb } from './test-db';

const opts = { today: '2026-11-17', now: new Date('2026-11-17T12:00:00Z') };

describe('cost basis typed by hand', () => {
  it('reads dollars the way people type them', () => {
    expect(dollarsToCents('17,000')).toBe(1_700_000);
    expect(dollarsToCents('$17000.50')).toBe(1_700_050);
    expect(dollarsToCents('')).toBeNull();
    expect(dollarsToCents('abc')).toBeNull();
    expect(dollarsToCents('0')).toBeNull();
    expect(dollarsToCents('-5')).toBeNull();
  });

  it('saves, shows and clears it, and keeps it through a refresh', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    const brokerage = (await listAccounts(db)).find((a) => a.type === 'investment')!;
    expect(brokerage.costBasisCents).toBeNull();

    await setAccountCostBasis(db, brokerage.id, { totalCents: 1_700_000 });
    expect((await listAccounts(db)).find((a) => a.id === brokerage.id)?.costBasisCents).toBe(1_700_000);

    // A later connection refresh only updates the balance.
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    expect((await listAccounts(db)).find((a) => a.id === brokerage.id)?.costBasisCents).toBe(1_700_000);

    await setAccountCostBasis(db, brokerage.id, null);
    expect((await listAccounts(db)).find((a) => a.id === brokerage.id)?.costBasisCents).toBeNull();
  });

  it('refuses zero, negative amounts and non-investment accounts', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    const all = await listAccounts(db);
    const checking = all.find((a) => a.type === 'checking')!;
    const brokerage = all.find((a) => a.type === 'investment')!;
    await expect(setAccountCostBasis(db, checking.id, { totalCents: 100_000 })).rejects.toThrow(/Only investment/);
    await expect(setAccountCostBasis(db, brokerage.id, { totalCents: 0 })).rejects.toThrow(/more than zero/);
    await expect(setAccountCostBasis(db, brokerage.id, { totalCents: -5 })).rejects.toThrow(/more than zero/);
    await expect(setAccountCostBasis(db, brokerage.id, { shares: 0, avgPrice: 10 })).rejects.toThrow(/shares you own/);
    await expect(setAccountCostBasis(db, brokerage.id, { shares: 10, avgPrice: -1 })).rejects.toThrow(/average cost/);
    await expect(setAccountCostBasis(db, 99999, { totalCents: 100 })).rejects.toThrow(/not found/);
  });

  it('works out the total from shares × average cost, and a typed total clears them', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    const brokerage = (await listAccounts(db)).find((a) => a.type === 'investment')!;
    const get = async () => (await listAccounts(db)).find((a) => a.id === brokerage.id)!;

    await setAccountCostBasis(db, brokerage.id, { shares: 3120.5, avgPrice: 76.5651 });
    let a = await get();
    expect(a.costBasisCents).toBe(Math.round(3120.5 * 76.5651 * 100));
    expect(a.costShares).toBe(3120.5);
    expect(a.costAvgPrice).toBe(76.5651);

    await setAccountCostBasis(db, brokerage.id, { totalCents: 2_000_000 });
    a = await get();
    expect(a.costBasisCents).toBe(2_000_000);
    expect(a.costShares).toBeNull();
    expect(a.costAvgPrice).toBeNull();

    await setAccountCostBasis(db, brokerage.id, { shares: 10, avgPrice: 5 });
    await setAccountCostBasis(db, brokerage.id, null);
    a = await get();
    expect([a.costBasisCents, a.costShares, a.costAvgPrice]).toEqual([null, null, null]);
  });
});
