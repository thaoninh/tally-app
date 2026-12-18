import { describe, expect, it } from 'vitest';
import { accounts, transactions } from '@/db/schema';
import { listCategories, listTransactions } from './data';
import { testDb } from './test-db';

describe('transactions filtered by category', () => {
  it('returns only that category, and combines with account and date filters', async () => {
    const db = await testDb();
    const categories = await listCategories(db);
    const id = (name: string) => categories.find((c) => c.name === name && c.parentId === null)!.id;
    const [account] = await db.insert(accounts).values({ name: 'Checking', type: 'checking' }).returning({ id: accounts.id });
    const [other] = await db.insert(accounts).values({ name: 'Savings', type: 'savings' }).returning({ id: accounts.id });
    await db.insert(transactions).values([
      { accountId: account!.id, date: '2026-11-10', amountCents: -1200, name: 'HEB', categoryId: id('Groceries') },
      { accountId: account!.id, date: '2026-11-11', amountCents: -800, name: 'Safeway', categoryId: id('Groceries') },
      { accountId: account!.id, date: '2026-11-05', amountCents: -100, name: 'Old groceries', categoryId: id('Groceries') },
      { accountId: other!.id, date: '2026-11-14', amountCents: -400, name: 'Other account', categoryId: id('Groceries') },
      { accountId: account!.id, date: '2026-11-12', amountCents: -2000, name: 'Rent', categoryId: id('Mortgage & rent') },
      { accountId: account!.id, date: '2026-11-13', amountCents: -300, name: 'No category' },
    ]);
    const names = async (f: Parameters<typeof listTransactions>[1]) => (await listTransactions(db, f)).map((r) => r.name);

    expect(await names({ categoryId: id('Groceries') })).toEqual(['Other account', 'Safeway', 'HEB', 'Old groceries']);
    expect(await names({ categoryId: id('Groceries'), accountId: account!.id })).toEqual(['Safeway', 'HEB', 'Old groceries']);
    expect(await names({ categoryId: id('Groceries'), from: '2026-11-10', to: '2026-11-11' })).toEqual(['Safeway', 'HEB']);
    expect(await names({ categoryId: id('Mortgage & rent') })).toEqual(['Rent']);
    expect(await names({})).toHaveLength(6);
  });

  it('filters by a category under an investment property too', async () => {
    const db = await testDb();
    const categories = await listCategories(db);
    const property = categories.find((c) => c.name === 'Property 1' && c.kind === 'group')!;
    const rent = categories.find((c) => c.parentId === property.id && c.name === 'Rent')!;
    const [account] = await db.insert(accounts).values({ name: 'Checking', type: 'checking' }).returning({ id: accounts.id });
    await db.insert(transactions).values([
      { accountId: account!.id, date: '2026-11-10', amountCents: 150000, name: 'Tenant', categoryId: rent.id },
      { accountId: account!.id, date: '2026-11-11', amountCents: -5000, name: 'Repairs', categoryId: categories.find((c) => c.parentId === property.id && c.name === 'Repairs & maintenance')!.id },
    ]);
    expect((await listTransactions(db, { categoryId: rent.id })).map((r) => r.name)).toEqual(['Tenant']);
    expect((await listTransactions(db, { categoryId: property.id })).map((r) => r.name)).toEqual([]);
  });
});

describe('entries dated after today (QA 2026-12-18)', () => {
  it('count only once their date comes, on every page, and show as scheduled before that', async () => {
    const { countedTransactions, flows, scheduledTransactions } = await import('./data');
    const { summarize } = await import('@/lib/summary');
    const db = await testDb();
    const categories = await listCategories(db);
    const id = (name: string) => categories.find((c) => c.name === name && c.parentId === null)!.id;
    const [account] = await db.insert(accounts).values({ name: 'Cash', type: 'checking' }).returning({ id: accounts.id });
    await db.insert(transactions).values([
      { accountId: account!.id, date: '2026-12-03', amountCents: 500000, name: 'Paycheck', categoryId: id('Paycheck') },
      { accountId: account!.id, date: '2026-12-10', amountCents: -12000, name: 'Groceries', categoryId: id('Groceries') },
      { accountId: account!.id, date: '2026-12-17', amountCents: -3000, name: 'Today', categoryId: id('Groceries') },
      { accountId: account!.id, date: '2026-12-31', amountCents: 250000, name: 'Year-end bonus', categoryId: id('Paycheck'), source: 'manual' },
    ]);
    const today = '2026-12-17';

    // Home, Cash flow (flows) and Reports (countedTransactions) leave Dec 31 out of "Dec 1–17 (so far)".
    const s = summarize(await flows(db, '2026-12-01', '2026-12-31', today));
    expect({ income: s.income, spending: s.spending, net: s.net }).toEqual({ income: 500000, spending: 15000, net: 485000 });
    const counted = await countedTransactions(db, '2026-12-01', '2026-12-31', today);
    expect(counted.map((r) => r.description)).toEqual(['Paycheck', 'Groceries', 'Today']);
    // The drill-down lists the same rows.
    const listed = await listTransactions(db, { flow: { area: 'job', kind: 'income' }, from: '2026-12-01', to: '2026-12-31', today, limit: 100 });
    expect(listed.map((r) => r.name)).toEqual(['Paycheck']);

    // It shows as scheduled until then.
    expect((await scheduledTransactions(db, '2026-12-01', '2026-12-31', today)).map((r) => [r.date, r.description, r.cents])).toEqual([
      ['2026-12-31', 'Year-end bonus', 250000],
    ]);
    // On Dec 31 it counts, and nothing is scheduled.
    expect(summarize(await flows(db, '2026-12-01', '2026-12-31', '2026-12-31')).income).toBe(750000);
    expect(await scheduledTransactions(db, '2026-12-01', '2026-12-31', '2026-12-31')).toEqual([]);
    // A past month is untouched.
    expect(await scheduledTransactions(db, '2026-11-01', '2026-11-30', today)).toEqual([]);
  });
});
