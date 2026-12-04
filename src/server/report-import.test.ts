import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, categories, plaidItems, rules, transactions } from '@/db/schema';
import { summarize } from '@/lib/summary';
import { flows } from './data';
import { createIncomeSource } from './income';
import { applyReportImport, planReportImport, undoReportImport } from './report-import';
import { testDb } from './test-db';

const HEADER = 'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id';
const line = (date: string, merchant: string, category: string, account: string, amount: string, id: string, pending = false) =>
  `${date},${merchant},${category},${account},"${merchant.toUpperCase()}, TX",,${amount},,Shared,false,,,${pending},${id}`;

const CSV = [
  HEADER,
  // An Amex card Plaid can't connect.
  line('2026-10-03', 'Costco', 'Groceries', 'Platinum Card® (...1002)', '-120.00', '1'),
  line('2026-10-05', 'Amex', 'Credit Card Payment', 'Platinum Card® (...1002)', '120.00', '2'),
  line('2026-10-06', 'Amazon', 'Credit Card Payment', 'Platinum Card® (...1002)', '-15.00', '3'),
  line('2026-10-07', 'Misc', 'Miscellaneous', 'Platinum Card® (...1002)', '-9.00', '4'),
  line('2026-10-08', 'Pending', 'Shopping', 'Platinum Card® (...1002)', '-1.00', '5', true),
  // A paycheck into an Amex checking account (also entered on the Income tab).
  line('2026-10-15', 'Acme', 'Paychecks', 'Rewards Checking (...2684)', '3250.00', '6'),
  // A connected checking account: one row Tally has, one older than Plaid's history, one in range.
  line('2026-10-10', 'HEB', 'Groceries', 'TOTAL CHECKING (...2890)', '-50.00', '7'),
  line('2026-08-01', 'Old', 'Shopping', 'TOTAL CHECKING (...2890)', '-70.00', '8'),
  line('2026-10-20', 'Tip changed', 'Dining Out', 'TOTAL CHECKING (...2890)', '-33.00', '9'),
  // Not connected under this number and not a card Plaid can't connect: skipped until you choose.
  line('2026-10-09', 'Cap', 'Shopping', 'Venture X (...2640)', '-5.00', '11'),
  // No account number: skipped.
  line('2026-10-08', 'BSI', 'Transfer', 'Alkaid Dr', '1837.09', '10'),
].join('\n');

async function setup() {
  const db = await testDb();
  const [item] = await db
    .insert(plaidItems)
    .values({ itemId: 'item', accessToken: 'x', institutionName: 'Chase', kind: 'banking' })
    .returning({ id: plaidItems.id });
  const [chase] = await db
    .insert(accounts)
    .values({ plaidItemId: item!.id, plaidAccountId: 'acc', name: 'Total Checking', mask: '2890', type: 'checking' })
    .returning({ id: accounts.id });
  await db.insert(transactions).values([
    { accountId: chase!.id, date: '2026-09-01', amountCents: -1, name: 'first', plaidTransactionId: 'p0' },
    { accountId: chase!.id, date: '2026-10-11', amountCents: -5000, name: 'HEB', plaidTransactionId: 'p1' },
    { accountId: chase!.id, date: '2026-10-20', amountCents: -2800, name: 'Tip changed', plaidTransactionId: 'p2' },
  ]);
  return { db, chaseId: chase!.id };
}

describe('filling gaps from a report', () => {
  it('plans per account without changing anything', async () => {
    const { db, chaseId } = await setup();
    await createIncomeSource(db, { name: 'My paycheck', amountCents: 325000, frequency: 'monthly', startDate: '2026-10-15', endDate: null, categoryId: null });
    const plan = await planReportImport(db, CSV);
    const by = Object.fromEntries(plan.accounts.map((a) => [a.account, a]));
    expect(by['Platinum Card® (...1002)']).toMatchObject({ target: 'new', rows: 5, pending: 1, add: 4 });
    expect(by['TOTAL CHECKING (...2890)']).toMatchObject({ target: chaseId, connected: true, matched: 1, inRange: 1, add: 1, plaidFrom: '2026-09-01', addFrom: '2026-08-01' });
    expect(by['Alkaid Dr']).toMatchObject({ target: 'skip', add: 0 });
    expect(by['Venture X (...2640)']).toMatchObject({ target: 'skip', suggested: 'skip', add: 0 });
    expect(plan.add).toBe(6);
    expect(plan.unmapped).toEqual([{ category: 'Miscellaneous', count: 1 }]);
    expect(plan.overlaps).toEqual([{ kind: 'income', name: 'My paycheck', count: 1, cents: 325000 }]);
    expect(await db.select().from(transactions)).toHaveLength(3);
  });

  it('adds what is missing once, marked as from a report, and keeps Cash flow from counting twice', async () => {
    const { db } = await setup();
    await createIncomeSource(db, { name: 'My paycheck', amountCents: 325000, frequency: 'monthly', startDate: '2026-10-15', endDate: null, categoryId: null });
    const before = summarize(await flows(db, '2026-10-01', '2026-10-31'));
    expect(before.job).toBe(325000); // estimated from the Income tab

    const { inserted, created } = await applyReportImport(db, CSV);
    expect(inserted).toBe(6);
    expect(created.map((c) => c.name).sort()).toEqual(['Platinum Card®', 'Rewards Checking']);
    const amex = await db.select().from(accounts).where(eq(accounts.mask, '1002'));
    expect(amex[0]).toMatchObject({ type: 'credit_card', institutionName: 'American Express', plaidItemId: null });
    const added = await db.select().from(transactions).where(eq(transactions.source, 'report'));
    expect(added).toHaveLength(6);
    expect(added.every((t) => t.importId)).toBe(true);

    const rows = await flows(db, '2026-10-01', '2026-10-31');
    const s = summarize(rows);
    // The paycheck is now a real transaction, and the estimate steps aside.
    expect(s.job).toBe(325000);
    expect(rows.some((r) => r.fromIncome)).toBe(false);
    // The card payment is a transfer; the purchase filed as a payment still counts as spending.
    expect(s.spending).toBe(12000 + 1500 + 900 + 5000 + 2800);

    // A second run adds nothing.
    const again = await applyReportImport(db, CSV);
    expect(again.inserted).toBe(0);
    expect(again.plan.accounts.find((a) => a.account === 'Platinum Card® (...1002)')).toMatchObject({ alreadyLoaded: 4, add: 0 });

    expect(await undoReportImport(db)).toBe(6);
  });

  it('can be told where an account goes and to fill dates Plaid covers', async () => {
    const { db } = await setup();
    const plan = await planReportImport(db, CSV, { mapping: { 'Platinum Card® (...1002)': 'skip' }, includeInRange: true });
    const by = Object.fromEntries(plan.accounts.map((a) => [a.account, a]));
    expect(by['Platinum Card® (...1002)']!.add).toBe(0);
    expect(by['TOTAL CHECKING (...2890)']).toMatchObject({ add: 2, inRange: 0 });
  });

  it("doesn't let a transfer rule file a paycheck deposit as a card payment", async () => {
    const db = await testDb();
    const cats = await db.select().from(categories);
    const cardPayment = cats.find((c) => c.kind === 'transfer' && /credit card payment/i.test(c.name))!;
    await db.insert(rules).values({ match: 'american express', categoryId: cardPayment.id, accountId: null });
    const csv = [
      HEADER,
      line('2026-11-13', 'American Express', 'Paychecks', 'Rewards Checking (...2684)', '4586.80', 'p1'),
      line('2026-11-17', 'American Express', 'Credit Card Payment', 'Rewards Checking (...2684)', '-46.00', 'p2'),
    ].join('\n');
    await applyReportImport(db, csv);
    const rows = await db.select().from(transactions);
    const name = (id: number | null) => cats.find((c) => c.id === id)?.name;
    expect(rows.map((r) => [r.amountCents, name(r.categoryId), r.categorizedBy]).sort()).toEqual([
      [-4600, 'Credit card payment', 'rule'],
      [458680, 'Paycheck', 'auto'],
    ]);
    expect(summarize(await flows(db, '2026-11-01', '2026-11-30')).job).toBe(458680);
  });
});
