import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, rules, transactions } from '@/db/schema';
import { listCategories, listRules } from './data';
import { createRule, deleteRule } from './mutations';
import { updateRule } from './rules';
import { testDb } from './test-db';

describe('editing a rule (QA 2026-12-17 #16)', () => {
  async function setup() {
    const db = await testDb();
    const cats = await listCategories(db);
    const id = (name: string) => cats.find((c) => c.name === name && c.parentId === null)!.id;
    const [card] = await db.insert(accounts).values({ name: 'Visa', type: 'credit_card' }).returning({ id: accounts.id });
    const [a, b, mine] = await db
      .insert(transactions)
      .values([
        { accountId: card!.id, date: '2026-12-01', amountCents: -500, name: 'BLUE BOTTLE 1' },
        { accountId: card!.id, date: '2026-12-02', amountCents: -500, name: 'BLUE BOTTLE COFFEE 2' },
        { accountId: card!.id, date: '2026-12-03', amountCents: -500, name: 'BLUE BOTTLE 3', categoryId: id('Groceries'), categorizedBy: 'user' },
      ])
      .returning({ id: transactions.id });
    return { db, cats, id, a: a!.id, b: b!.id, mine: mine!.id };
  }
  const categoryOf = async (db: Awaited<ReturnType<typeof testDb>>, txId: number) =>
    (await db.select({ c: transactions.categoryId, by: transactions.categorizedBy }).from(transactions).where(eq(transactions.id, txId)))[0];

  it('changes the category and files matching transactions again, never ones filed by hand', async () => {
    const { db, id, a, b, mine } = await setup();
    expect(await createRule(db, 'blue bottle', id('Restaurants'))).toBe(2);
    const [rule] = await listRules(db);
    expect(await updateRule(db, rule!.id, { match: 'blue bottle', categoryId: id('Coffee') })).toBe(2);
    expect(await categoryOf(db, a)).toEqual({ c: id('Coffee'), by: 'rule' });
    expect(await categoryOf(db, b)).toEqual({ c: id('Coffee'), by: 'rule' });
    expect(await categoryOf(db, mine)).toEqual({ c: id('Groceries'), by: 'user' });
    expect((await listRules(db))[0]).toMatchObject({ match: 'blue bottle', categoryId: id('Coffee') });
  });

  it('changes the text it looks for', async () => {
    const { db, id, a, b } = await setup();
    await createRule(db, 'nothing like it', id('Coffee'));
    const [rule] = await listRules(db);
    expect(await updateRule(db, rule!.id, { match: '  Blue Bottle Coffee ', categoryId: id('Coffee') })).toBe(1);
    expect((await categoryOf(db, a))!.c).toBeNull();
    expect((await categoryOf(db, b))!.c).toBe(id('Coffee'));
    expect((await listRules(db))[0]!.match).toBe('Blue Bottle Coffee');
  });

  it('refuses short text, a property heading, a second rule for the same text, and a deleted rule', async () => {
    const { db, cats, id } = await setup();
    await createRule(db, 'starbucks', id('Coffee'));
    await createRule(db, 'peets', id('Coffee'));
    const [peets, starbucks] = await listRules(db);
    await expect(updateRule(db, peets!.id, { match: 'a', categoryId: id('Coffee') })).rejects.toThrow(/two letters/);
    const heading = cats.find((c) => c.kind === 'group')!;
    await expect(updateRule(db, peets!.id, { match: 'peets', categoryId: heading.id })).rejects.toThrow(/property/);
    await expect(updateRule(db, peets!.id, { match: 'STARBUCKS', categoryId: id('Coffee') })).rejects.toThrow(/already a rule/);
    await deleteRule(db, starbucks!.id);
    await expect(updateRule(db, starbucks!.id, { match: 'starbucks', categoryId: id('Coffee') })).rejects.toThrow(/already deleted/);
    expect(await db.select().from(rules)).toHaveLength(1);
  });
});
