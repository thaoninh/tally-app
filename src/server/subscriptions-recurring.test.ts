import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, transactions } from '@/db/schema';
import { listCategories } from './data';
import { createRule, setTransactionCategory, setTransactionFlags, setTransactionsCategory } from './mutations';
import { testDb } from './test-db';

async function setup() {
  const db = await testDb();
  const cats = await listCategories(db);
  const id = (name: string) => cats.find((c) => c.name === name && c.parentId === null)!.id;
  const [card] = await db.insert(accounts).values({ name: 'Visa', type: 'credit_card' }).returning({ id: accounts.id });
  const add = async (name: string, categoryId: number | null = null) => {
    const [row] = await db
      .insert(transactions)
      .values({ accountId: card!.id, date: '2026-11-19', amountCents: -1549, name, categoryId })
      .returning({ id: transactions.id });
    return row!.id;
  };
  const recurring = async (txnId: number) =>
    (await db.select({ r: transactions.recurring }).from(transactions).where(eq(transactions.id, txnId)))[0]!.r;
  return { db, id, add, recurring };
}

describe('Subscriptions are recurring', () => {
  it('marks a transaction recurring when it arrives already filed under Subscriptions', async () => {
    const { id, add, recurring } = await setup();
    expect(await recurring(await add('NETFLIX', id('Subscriptions')))).toBe(true);
    expect(await recurring(await add('TARGET', id('Shopping')))).toBe(false);
  });

  it('marks it recurring when filed by hand, in bulk or by a rule', async () => {
    const { db, id, add, recurring } = await setup();
    const one = await add('NETFLIX');
    await setTransactionCategory(db, one, id('Subscriptions'), false);
    expect(await recurring(one)).toBe(true);

    const two = await add('SPOTIFY');
    await setTransactionsCategory(db, [two], id('Subscriptions'));
    expect(await recurring(two)).toBe(true);

    const three = await add('HULU 123');
    await createRule(db, 'HULU', id('Subscriptions'));
    expect(await recurring(three)).toBe(true);
  });

  it('lets you untick Recurring afterwards, and leaves it on when moved to another category', async () => {
    const { db, id, add, recurring } = await setup();
    const txn = await add('NETFLIX', id('Subscriptions'));
    await setTransactionFlags(db, txn, { recurring: false, fixedCost: false }, false);
    expect(await recurring(txn)).toBe(false);
    await setTransactionCategory(db, txn, id('Entertainment'), false);
    expect(await recurring(txn)).toBe(false);
    await setTransactionCategory(db, txn, id('Subscriptions'), false);
    expect(await recurring(txn)).toBe(true);
    await setTransactionCategory(db, txn, id('Entertainment'), false);
    expect(await recurring(txn)).toBe(true);
  });
});
