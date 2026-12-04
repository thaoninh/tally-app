import { describe, expect, it } from 'vitest';
import { accounts, categories, transactions } from '@/db/schema';
import { summarize } from '@/lib/summary';
import { flows } from './data';
import { createMortgage } from './loans';
import { estimatedMortgagePayments, firstPaymentDate } from './mortgage-payments';
import { testDb } from './test-db';

const base = {
  name: 'Home mortgage',
  lender: 'Big Bank',
  ratePercent: 6,
  paymentCents: 179865,
  escrowCents: 45000,
  paymentDay: 1,
  balanceCents: 30_000_000,
  balanceDate: '2026-10-15',
  propertyId: null as number | null,
};
const today = '2026-11-19';

describe('mortgage payments counted in cash flow', () => {
  it('adds each month’s payment as a fixed, recurring cost, filed by home or property', async () => {
    const db = await testDb();
    const property = (await db.select().from(categories)).find((c) => c.kind === 'group')!;
    const home = await createMortgage(db, base);
    const rental = await createMortgage(db, { ...base, name: 'Oak St loan', propertyId: property.id, paymentCents: 150000, escrowCents: 0 });

    const est = await estimatedMortgagePayments(db, '2026-11-01', '2026-11-30', today);
    expect(est).toHaveLength(2);
    expect(est.map((e) => [e.accountId, e.date, e.cents, e.area])).toEqual(
      expect.arrayContaining([
        [home, '2026-11-01', 224865, 'personal'],
        [rental, '2026-11-01', 150000, 'rental'],
      ]),
    );
    const cats = await db.select().from(categories);
    expect(cats.find((c) => c.id === est.find((e) => e.accountId === home)!.categoryId)?.name).toBe('Mortgage & rent');
    const oakCategory = cats.find((c) => c.id === est.find((e) => e.accountId === rental)!.categoryId)!;
    expect([oakCategory.name, oakCategory.parentId]).toEqual(['Mortgage', property.id]);

    // Nothing for days still ahead: December's payment isn't due yet.
    expect(await estimatedMortgagePayments(db, '2026-12-01', '2026-12-31', today)).toEqual([]);

    const s = summarize(await flows(db, '2026-11-01', '2026-11-30'));
    // flows() uses the real date; November 1 is in the past either way.
    expect(s.fixed).toBeGreaterThanOrEqual(224865 + 150000);
    expect(s.recurring).toBe(s.fixed);
  });

  it('skips a month whose payment is already in your transactions, without letting one payment cover two mortgages', async () => {
    const db = await testDb();
    const home = await createMortgage(db, base);
    const other = await createMortgage(db, { ...base, name: 'Second loan', paymentCents: 175000, escrowCents: 0 });
    const [checking] = await db.insert(accounts).values({ name: 'Checking', type: 'checking', balanceCents: 0 }).returning({ id: accounts.id });
    // The home loan's exact payment, a few days late. The second loan's ($1,750) is close but not within 1%.
    await db.insert(transactions).values({ accountId: checking!.id, date: '2026-11-04', amountCents: -224865, name: 'BIG BANK MTG PMT' });

    const est = await estimatedMortgagePayments(db, '2026-11-01', '2026-11-30', today);
    expect(est.map((e) => e.accountId)).toEqual([other]);
    expect(est.some((e) => e.accountId === home)).toBe(false);
  });

  it('starts from when a 30-year loan would have begun', () => {
    const terms = { ratePercent: 6, paymentCents: 179865, paymentDay: 1, statementBalanceCents: 30_000_000, statementDate: '2026-10-15' };
    const first = firstPaymentDate(terms, today);
    // $300,000 at 6% with $1,798.65 a month is a fresh 30-year loan: payments began about now.
    expect(first >= '2026-09-01' && first <= '2026-12-01').toBe(true);
  });
});
