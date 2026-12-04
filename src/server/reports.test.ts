import { describe, expect, it } from 'vitest';
import { accounts, categories, transactions } from '@/db/schema';
import { summarizeReport } from '@/lib/report';
import { summarize } from '@/lib/summary';
import { flows } from './data';
import { createIncomeSource } from './income';
import { createMortgage } from './loans';
import { reportRows, saveReport, listSavedReports, deleteSavedReport } from './reports';
import { testDb } from './test-db';

describe('report rows', () => {
  it('agree with Cash flow, estimates included and labelled', async () => {
    const db = await testDb();
    const cats = await db.select().from(categories);
    const id = (name: string) => cats.find((c) => c.name === name && c.parentId === null)!.id;
    const [acct] = await db.insert(accounts).values({ name: 'Checking', type: 'checking' }).returning({ id: accounts.id });
    const [hidden] = await db.insert(accounts).values({ name: 'Old', type: 'checking', hidden: true }).returning({ id: accounts.id });
    await db.insert(transactions).values([
      { accountId: acct!.id, date: '2026-10-02', amountCents: -12000, name: 'HEB', categoryId: id('Groceries') },
      { accountId: acct!.id, date: '2026-10-03', amountCents: 2000, name: 'Refund', categoryId: id('Groceries') },
      { accountId: acct!.id, date: '2026-10-04', amountCents: -50000, name: 'Card payment', categoryId: id('Credit card payment') },
      { accountId: acct!.id, date: '2026-10-05', amountCents: -700, name: 'Odd' },
      { accountId: acct!.id, date: '2026-10-06', amountCents: -900, name: 'Left out', excluded: true },
      { accountId: acct!.id, date: '2026-10-07', amountCents: -300, name: 'Report row', source: 'report', importId: 'r1' },
      { accountId: hidden!.id, date: '2026-10-08', amountCents: -100, name: 'Hidden' },
    ]);
    await createIncomeSource(db, { name: 'My paycheck', amountCents: 300000, frequency: 'monthly', startDate: '2026-10-15', endDate: null, categoryId: null });
    await createMortgage(db, {
      name: 'Home mortgage', lender: null, ratePercent: 6, paymentCents: 150000, escrowCents: 0, paymentDay: 1,
      balanceCents: 30000000, balanceDate: '2026-09-15', propertyId: null,
    });
    const [from, to] = ['2026-10-01', '2026-10-31'];
    const rows = await reportRows(db, from, to);
    const s = summarize(await flows(db, from, to));
    const r = summarizeReport(rows);
    expect(r.income).toBe(s.income);
    expect(r.spending).toBe(s.spending);
    expect(rows.filter((x) => x.source === 'estimate').map((x) => x.merchant).sort()).toEqual(['Home mortgage (estimated)', 'My paycheck (estimated)']);
    expect(rows.find((x) => x.description === 'Report row')!.source).toBe('report');
    expect(rows.some((x) => x.description === 'Card payment' || x.description === 'Hidden' || x.description === 'Left out')).toBe(false);
  });

  it('saves named views', async () => {
    const db = await testDb();
    const id = await saveReport(db, 'Amex spending', 'tab=spending&acc=2');
    expect((await listSavedReports(db)).map((r) => [r.name, r.query])).toEqual([['Amex spending', '?tab=spending&acc=2']]);
    await deleteSavedReport(db, id);
    expect(await listSavedReports(db)).toEqual([]);
  });
});
