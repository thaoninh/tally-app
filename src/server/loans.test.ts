import { describe, expect, it } from 'vitest';
import { accounts, balanceHistory, categories } from '@/db/schema';
import { createMortgage, deleteMortgage, listMortgages, refreshManualLoans, updateMortgage } from './loans';
import { testDb } from './test-db';

const base = {
  name: 'Home mortgage',
  lender: 'Big Bank',
  ratePercent: 6,
  paymentCents: 179865,
  escrowCents: 45000,
  paymentDay: 1,
  balanceCents: 30_000_000,
  balanceDate: '2026-01-15',
  propertyId: null as number | null,
};

describe('mortgages you enter yourself', () => {
  it('follows the schedule, links to a property, and can be corrected and removed', async () => {
    const db = await testDb();
    const property = (await db.select().from(categories)).find((c) => c.kind === 'group')!;
    const home = await createMortgage(db, base);
    const rental = await createMortgage(db, { ...base, name: 'Oak St loan', propertyId: property.id, balanceCents: 20_000_000 });

    await refreshManualLoans(db, '2026-03-15');
    const [acct] = await db.select().from(accounts).where((await import('drizzle-orm')).eq(accounts.id, home));
    // Two payments (Feb 1, Mar 1) came off the balance; loans are stored as negative.
    expect(acct!.balanceCents).toBeLessThan(-29_900_000);
    expect(acct!.balanceCents).toBeGreaterThan(-30_000_000);
    expect((await db.select().from(balanceHistory)).length).toBeGreaterThan(0);

    const list = await listMortgages(db, '2026-03-15');
    const oak = list.find((m) => m.accountId === rental)!;
    expect(oak.propertyName).toBe(property.name);
    expect(oak.nextPayment).toBe('2026-04-01');
    expect(oak.interestThisYearCents).toBeGreaterThan(0);

    await updateMortgage(db, home, { ...base, balanceCents: 25_000_000, balanceDate: '2026-03-15' });
    expect((await listMortgages(db, '2026-03-15')).find((m) => m.accountId === home)!.balanceCents).toBe(25_000_000);

    await expect(createMortgage(db, { ...base, ratePercent: 99 })).rejects.toThrow(/rate/);
    await expect(createMortgage(db, { ...base, balanceDate: '2999-01-01' })).rejects.toThrow(/future/);

    await deleteMortgage(db, home);
    expect((await listMortgages(db, '2026-03-15')).map((m) => m.accountId)).toEqual([rental]);
  });
});
