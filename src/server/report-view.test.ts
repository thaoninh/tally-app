import { describe, expect, it } from 'vitest';
import { accounts, categories, transactions } from '@/db/schema';
import { parseReportQuery, reportDetail, reportDetailHref, summarizeReport } from '@/lib/report';
import { createIncomeSource } from './income';
import { createMortgage } from './loans';
import { loadReport } from './report-view';
import { testDb } from './test-db';

/** Bug #6: a Cash flow tile's detail page must list exactly what the tile adds up. */
describe('Cash flow tile details', () => {
  it('total equals the tile for the same view, filters and estimates included', async () => {
    const db = await testDb();
    const cats = await db.select().from(categories);
    const id = (name: string) => cats.find((c) => c.name === name && c.parentId === null)!.id;
    const [checking, card] = await db
      .insert(accounts)
      .values([
        { name: 'Checking', type: 'checking' },
        { name: 'Amex', type: 'credit_card' },
      ])
      .returning({ id: accounts.id });
    await db.insert(transactions).values([
      // Last year
      { accountId: checking!.id, date: '2025-06-02', amountCents: 400000, name: 'Old paycheck', categoryId: id('Paycheck') },
      { accountId: card!.id, date: '2025-06-03', amountCents: -25000, name: 'Old HEB', categoryId: id('Groceries') },
      // This year
      { accountId: checking!.id, date: '2026-10-01', amountCents: 500000, name: 'Paycheck', categoryId: id('Paycheck') },
      { accountId: checking!.id, date: '2026-10-02', amountCents: -12000, name: 'HEB', categoryId: id('Groceries') },
      { accountId: card!.id, date: '2026-10-03', amountCents: -8000, name: 'HEB', categoryId: id('Groceries') },
      { accountId: card!.id, date: '2026-10-04', amountCents: 2000, name: 'HEB refund', categoryId: id('Groceries') },
      { accountId: card!.id, date: '2026-10-05', amountCents: -700, name: 'Odd' },
      { accountId: card!.id, date: '2026-10-07', amountCents: -300, name: 'Report row', source: 'report', importId: 'r1', categoryId: id('Groceries') },
    ]);
    await createIncomeSource(db, { name: 'Side gig', amountCents: 30000, frequency: 'monthly', startDate: '2025-01-15', endDate: null, categoryId: null });
    await createMortgage(db, {
      name: 'Home mortgage', lender: null, ratePercent: 6, paymentCents: 150000, escrowCents: 0, paymentDay: 1,
      balanceCents: 30000000, balanceDate: '2025-01-01', propertyId: null,
    });

    const today = '2026-11-19';
    const views = [
      {},
      { range: 'last_year' },
      { range: 'last_year', acc: String(card!.id) },
      { acc: String(checking!.id) },
      { acc: '0' },
      { cat: String(id('Groceries')) },
      { area: 'personal' },
      { src: 'noreport' },
      { range: 'custom', from: '2026-10-02', to: '2026-10-31', acc: String(card!.id), src: 'noreport' },
    ];
    for (const view of views) {
      // What the Reports page shows on its tiles…
      const reports = await loadReport(db, parseReportQuery(view, today));
      const tile = summarizeReport(reports.filtered);
      for (const kind of ['income', 'expense'] as const) {
        // …and what the detail page loads from the tile's link.
        const params = Object.fromEntries(new URL(reportDetailHref(parseReportQuery(view, today), kind), 'https://tally.test').searchParams);
        const detail = reportDetail((await loadReport(db, parseReportQuery(params, today))).filtered, kind);
        expect(detail.total, `${kind} for ${JSON.stringify(view)}`).toBe(kind === 'income' ? tile.income : tile.spending);
      }
    }

    // Last year really is last year (the first filter used to be dropped, showing this year).
    const lastYear = reportDetail((await loadReport(db, parseReportQuery({ range: 'last_year' }, today))).filtered, 'expense');
    expect(lastYear.actual.map((r) => r.description)).toEqual(['Old HEB']);
    expect(lastYear.estimated.length).toBeGreaterThan(0);
    expect(lastYear.rows.every((r) => r.date.startsWith('2025-'))).toBe(true);

    // Estimates are listed apart and still count toward the total.
    const income = reportDetail((await loadReport(db, parseReportQuery({}, today))).filtered, 'income');
    expect(income.estimated.every((r) => r.fromIncome === 'Side gig')).toBe(true);
    expect(income.estimatedTotal).toBeGreaterThan(0);
    expect(income.total).toBe(income.actualTotal + income.estimatedTotal);
  });
});
