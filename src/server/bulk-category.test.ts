import { inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, rules, transactions, transactionSplits } from '@/db/schema';
import { listCategories } from './data';
import { setTransactionsCategory } from './mutations';
import { draftFromText, saveReceipt } from './receipts';
import { testDb } from './test-db';

async function setup() {
  const db = await testDb();
  const cats = await listCategories(db);
  const id = (name: string) => cats.find((c) => c.name === name && c.parentId === null)!.id;
  const [card] = await db.insert(accounts).values({ name: 'Visa', type: 'credit_card' }).returning({ id: accounts.id });
  const rows = await db
    .insert(transactions)
    .values([
      { accountId: card!.id, date: '2026-11-19', amountCents: -1967, name: 'TARGET 00012345' },
      { accountId: card!.id, date: '2026-11-18', amountCents: -500, name: 'COSTCO', categoryId: id('Shopping'), categorizedBy: 'rule' },
      { accountId: card!.id, date: '2026-11-17', amountCents: -800, name: 'TARGET 999' },
    ])
    .returning({ id: transactions.id });
  return { db, cats, id, ids: rows.map((r) => r.id) };
}

describe('setTransactionsCategory (bug #19)', () => {
  it('files only the selected transactions under one category, by hand, with no rule', async () => {
    const { db, id, ids } = await setup();
    const groceries = id('Groceries');
    expect(await setTransactionsCategory(db, [ids[0]!, ids[1]!, ids[1]!], groceries)).toBe(2);
    const after = await db.select().from(transactions).where(inArray(transactions.id, ids));
    const byId = new Map(after.map((r) => [r.id, r]));
    expect(byId.get(ids[0]!)).toMatchObject({ categoryId: groceries, categorizedBy: 'user' });
    expect(byId.get(ids[1]!)).toMatchObject({ categoryId: groceries, categorizedBy: 'user' });
    // The other TARGET charge was not selected and stays as it was.
    expect(byId.get(ids[2]!)).toMatchObject({ categoryId: null });
    expect(await db.select().from(rules)).toHaveLength(0);
  });

  it('clears the category with null, and ignores an empty selection', async () => {
    const { db, ids } = await setup();
    expect(await setTransactionsCategory(db, [], null)).toBe(0);
    expect(await setTransactionsCategory(db, [ids[1]!], null)).toBe(1);
    const [row] = await db.select().from(transactions).where(inArray(transactions.id, [ids[1]!]));
    expect(row).toMatchObject({ categoryId: null, categorizedBy: null });
  });

  it('refuses a property heading', async () => {
    const { db, cats, ids } = await setup();
    const heading = cats.find((c) => c.kind === 'group');
    expect(heading).toBeDefined();
    await expect(setTransactionsCategory(db, ids, heading!.id)).rejects.toThrow(/property heading/);
  });

  it('undoes a receipt split, like picking one category on a single transaction', async () => {
    const { db, id, ids } = await setup();
    const text = 'TARGET\n11/18/2026\nKIDS SHIRT 12.00\nBANANAS 1.29\nORG MILK 5.49\nSUBTOTAL 18.78\nTAX 0.89\nTOTAL 19.67';
    const draft = await draftFromText(db, text, 'ocr', '2026-11-20');
    await saveReceipt(db, { ...draft, transactionId: ids[0]!, fileName: null, totalCents: draft.totalCents!, items: draft.items });
    expect((await db.select().from(transactionSplits)).length).toBeGreaterThan(0);
    await setTransactionsCategory(db, [ids[0]!], id('Shopping'));
    expect(await db.select().from(transactionSplits)).toHaveLength(0);
  });
});
