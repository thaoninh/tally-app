import { describe, expect, it } from 'vitest';
import { holdingOverrides, plaidItems } from '@/db/schema';
import { listHoldings } from './data';
import { createFakePlaid } from './fake-plaid';
import { clearHoldingOverride, setHoldingOverride } from './holding-overrides';
import { connectItem, syncItem } from './sync';
import { testDb } from './test-db';

const opts = { today: '2026-11-17', now: new Date('2026-11-17T12:00:00Z') };

async function setup() {
  const db = await testDb();
  const fake = createFakePlaid();
  await connectItem(db, fake.port, 'public-invest', 'investments', opts);
  const aapl = (await listHoldings(db)).find((h) => h.ticker === 'AAPL')!;
  const item = (await db.select().from(plaidItems))[0]!;
  return { db, fake, aapl, item };
}

describe('your corrections to brokerage holdings', () => {
  it('values your share count at the brokerage price and uses your cost', async () => {
    const { db, aapl } = await setup();
    // 20 shares at $231.50 with $3,000 cost; you sold 15 and the brokerage hasn't caught up.
    await setHoldingOverride(db, aapl.accountId, aapl.securityId, { quantity: 5, cost: { perShare: 150.25 } });
    const after = (await listHoldings(db)).find((h) => h.ticker === 'AAPL')!;
    expect(after).toMatchObject({ quantity: 5, valueCents: 115_750, costBasisCents: 75_125 });
    expect(after.edited).toEqual({ plaidQuantity: 20, plaidValueCents: 463_000, plaidCostBasisCents: 300_000 });
    // Other holdings are untouched.
    expect((await listHoldings(db)).filter((h) => h.edited).length).toBe(1);
  });

  it('keeps the brokerage value when only the cost changes, and can go back', async () => {
    const { db, aapl } = await setup();
    await setHoldingOverride(db, aapl.accountId, aapl.securityId, { quantity: null, cost: { totalCents: 250_000 } });
    expect((await listHoldings(db)).find((h) => h.ticker === 'AAPL')).toMatchObject({ quantity: 20, valueCents: 463_000, costBasisCents: 250_000 });

    await clearHoldingOverride(db, aapl.accountId, aapl.securityId);
    expect((await listHoldings(db)).find((h) => h.ticker === 'AAPL')).toMatchObject({ costBasisCents: 300_000, edited: null });

    await setHoldingOverride(db, aapl.accountId, aapl.securityId, { quantity: 0, cost: null });
    await setHoldingOverride(db, aapl.accountId, aapl.securityId, { quantity: null, cost: null });
    expect(await db.select().from(holdingOverrides)).toHaveLength(0);
  });

  it('a sold-out holding is worth nothing', async () => {
    const { db, aapl } = await setup();
    await setHoldingOverride(db, aapl.accountId, aapl.securityId, { quantity: 0, cost: { totalCents: 0 } });
    expect((await listHoldings(db)).find((h) => h.ticker === 'AAPL')).toMatchObject({ quantity: 0, valueCents: 0, costBasisCents: 0 });
  });

  it('stays through syncs with the same numbers, and goes once the brokerage sends new ones', async () => {
    const { db, fake, aapl, item } = await setup();
    await setHoldingOverride(db, aapl.accountId, aapl.securityId, { quantity: 5, cost: null });

    await syncItem(db, fake.port, item.id, opts);
    expect((await listHoldings(db)).find((h) => h.ticker === 'AAPL')?.quantity).toBe(5);

    const position = fake.state.holdings.find((h) => h.security_id === 'sec_aapl')!;
    position.quantity = 5;
    position.institution_value = 1157.5;
    await syncItem(db, fake.port, item.id, opts);
    expect(await db.select().from(holdingOverrides)).toHaveLength(0);
    expect((await listHoldings(db)).find((h) => h.ticker === 'AAPL')).toMatchObject({ quantity: 5, valueCents: 115_750, edited: null });
  });

  it('goes when the brokerage drops the holding', async () => {
    const { db, fake, aapl, item } = await setup();
    await setHoldingOverride(db, aapl.accountId, aapl.securityId, { quantity: 5, cost: null });
    fake.state.holdings = fake.state.holdings.filter((h) => h.security_id !== 'sec_aapl');
    await syncItem(db, fake.port, item.id, opts);
    expect(await db.select().from(holdingOverrides)).toHaveLength(0);
  });

  it('refuses a holding that is not there', async () => {
    const { db, aapl } = await setup();
    await expect(setHoldingOverride(db, aapl.accountId, 99_999, { quantity: 1, cost: null })).rejects.toThrow(/no longer/);
  });
});
