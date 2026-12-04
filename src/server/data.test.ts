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
