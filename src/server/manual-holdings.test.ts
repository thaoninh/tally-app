import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { accounts } from '@/db/schema';
import { addManualHolding, deleteManualHolding, listManualHoldings, updateManualHolding } from './manual-holdings';
import { testDb } from './test-db';

describe('holdings you enter by hand', () => {
  it('values each as its share of the balance, and follows the balance', async () => {
    const db = await testDb();
    const [k401] = await db.insert(accounts).values({ name: 'Sam 401(K)', type: 'retirement', balanceCents: 22_458_351 }).returning({ id: accounts.id });
    const fund = await addManualHolding(db, k401!.id, { name: 'FID FRDM BLND 2040 T', ticker: ' ', type: 'mutual fund', percent: 90, shares: 1000 });
    await addManualHolding(db, k401!.id, { name: 'Cash', ticker: null, type: 'cash', percent: 10, shares: null });

    const [first, second] = await listManualHoldings(db);
    expect([first!.name, first!.ticker, first!.valueCents, first!.price]).toEqual(['FID FRDM BLND 2040 T', null, 20_212_516, 202.12516]);
    expect([second!.isCash, second!.valueCents, second!.securityId < 0]).toEqual([true, 2_245_835, true]);

    await db.update(accounts).set({ balanceCents: 30_000_000 }).where(eq(accounts.id, k401!.id));
    await updateManualHolding(db, fund, { name: 'FID FRDM BLND 2040 T', ticker: 'abc', type: 'mutual fund', percent: 100, shares: null });
    await deleteManualHolding(db, second!.manualId);
    const after = await listManualHoldings(db);
    expect(after.map((h) => [h.ticker, h.valueCents, h.quantity])).toEqual([['ABC', 30_000_000, 0]]);

    await db.update(accounts).set({ hidden: true }).where(eq(accounts.id, k401!.id));
    expect(await listManualHoldings(db)).toEqual([]);
  });
});
