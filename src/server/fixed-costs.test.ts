import { describe, expect, it } from 'vitest';
import { accounts, categories, transactions } from '@/db/schema';
import { sankeyData } from '@/lib/report';
import { summarize } from '@/lib/summary';
import { countedTransactions, flows, listTransactions } from './data';
import { createMortgage } from './loans';
import { testDb } from './test-db';

const today = '2026-12-17';

describe('Fixed costs are the same number everywhere', () => {
  it('counts a property mortgage paid from the bank as fixed in Cash flow, Reports, the drill-down and the Transactions filter', async () => {
    const db = await testDb();
    const cats = await db.select().from(categories);
    const property = cats.find((c) => c.kind === 'group')!;
    const propertyMortgage = cats.find((c) => c.parentId === property.id && c.name === 'Mortgage')!;
    const groceries = cats.find((c) => c.name === 'Groceries' && c.parentId === null)!;
    const [checking] = await db.insert(accounts).values({ name: 'Checking', type: 'checking' }).returning({ id: accounts.id });
    // The rental's mortgage, paid from checking and filed under the property (never marked fixed).
    await createMortgage(db, {
      name: 'Alkaid Ct loan',
      lender: 'Big Bank',
      ratePercent: 6,
      paymentCents: 183709,
      escrowCents: 0,
      paymentDay: 1,
      balanceCents: 30_000_000,
      balanceDate: '2026-11-15',
      propertyId: property.id,
    });
    await db.insert(transactions).values([
      { accountId: checking!.id, date: '2026-12-01', amountCents: -183709, name: 'ALKAID CT MORTGAGE', categoryId: propertyMortgage.id },
      { accountId: checking!.id, date: '2026-12-03', amountCents: -9000, name: 'Insurance', categoryId: groceries.id, fixedCost: true, recurring: true },
      { accountId: checking!.id, date: '2026-12-04', amountCents: -5000, name: 'Groceries', categoryId: groceries.id },
    ]);

    const from = '2026-12-01';
    const to = '2026-12-31';
    const s = summarize(await flows(db, from, to));
    // The bank payment covers December, so nothing is estimated, and it still counts as fixed.
    expect(s.fixed).toBe(183709 + 9000);
    expect(s.recurring).toBe(9000);
    expect(s.spending).toBe(183709 + 9000 + 5000);

    // Reports' Sankey puts the same amount under "Fixed costs".
    const rows = await countedTransactions(db, from, to);
    const data = sankeyData(rows, { category: (id) => ({ name: cats.find((c) => c.id === id)!.name, emoji: '' }), account: () => '' }, true);
    expect(data.nodes.find((n) => n.name === 'Fixed costs')?.cents).toBe(s.fixed);

    // The Cash flow drill-down lists exactly those rows.
    const detail = await listTransactions(db, { flow: { kind: 'expense', flag: 'fixed' }, from, to, limit: 100 });
    expect(-detail.reduce((sum, r) => sum + r.amountCents, 0)).toBe(s.fixed);
    // And so does the Transactions page's "Fixed costs" filter.
    expect((await listTransactions(db, { fixedCost: true, from, to })).map((r) => r.name).sort()).toEqual(['ALKAID CT MORTGAGE', 'Insurance']);
  });

  it('counts the same mortgage as fixed in a month Tally has to estimate it', async () => {
    const db = await testDb();
    const property = (await db.select().from(categories)).find((c) => c.kind === 'group')!;
    await createMortgage(db, {
      name: 'Alkaid Ct loan',
      lender: 'Big Bank',
      ratePercent: 6,
      paymentCents: 183709,
      escrowCents: 0,
      paymentDay: 1,
      balanceCents: 30_000_000,
      balanceDate: '2026-11-15',
      propertyId: property.id,
    });
    const rows = (await countedTransactions(db, '2026-12-01', '2026-12-31')).filter((r) => r.date <= today);
    expect(summarize(rows.map((r) => ({ ...r, month: r.date.slice(0, 7) }))).fixed).toBe(183709);
  });
});
