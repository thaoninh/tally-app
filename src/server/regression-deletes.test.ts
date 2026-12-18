import { eq, inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addProperty } from '@/db/defaults';
import { accounts, categories, incomeSources, loanDetails, rules, transactions } from '@/db/schema';
import { summarize } from '@/lib/summary';
import { countedTransactions, flows, listRules, reviewCount } from './data';
import { createIncomeSource, deleteIncomeSource, listIncomeSources } from './income';
import { createMortgage, deleteMortgage, listMortgages } from './loans';
import { addManualTransaction } from './manual-transactions';
import { createCategory, createRule, deleteCategory, deleteRule } from './mutations';
import { addManualAccount } from './statement-import';
import { testDb } from './test-db';

/**
 * Regression guards for the delete paths QA re-checks each round (QA 2026-12-18, D1): what each
 * delete takes with it, and that the totals move by exactly what it counted. Bug reports, saved
 * reports and Upcoming bills (with Undo) already have round-trip tests in bugs.test.ts,
 * reports.test.ts and upcoming-expected.test.ts.
 */

type Db = Awaited<ReturnType<typeof testDb>>;

function pinToday(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${iso}T20:00:00Z`));
}

const DEC = { from: '2026-12-01', to: '2026-12-31' };
const month = async (db: Db) => summarize(await flows(db, DEC.from, DEC.to));
const topId = async (db: Db, name: string) => (await db.select().from(categories)).find((c) => c.name === name && c.parentId === null)!.id;

describe('deleting an income source', () => {
  beforeEach(() => pinToday('2027-01-05'));
  afterEach(() => vi.useRealTimers());

  it('takes its estimated deposits off Cash flow, exactly, and leaves the other sources', async () => {
    const db = await testDb();
    const keep = await createIncomeSource(db, { name: 'Paycheck', amountCents: 250_000, frequency: 'semimonthly', startDate: '2026-11-15', endDate: null, categoryId: null });
    const gone = await createIncomeSource(db, { name: 'Side gig', amountCents: 33_333, frequency: 'weekly', startDate: '2026-12-04', endDate: null, categoryId: null });
    const before = await month(db);
    const goneRows = (await countedTransactions(db, DEC.from, DEC.to)).filter((r) => r.fromIncome === 'Side gig');
    // Fridays Dec 4, 11, 18, 25.
    expect(goneRows.map((r) => r.date)).toEqual(['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25']);
    expect(before.income).toBe(2 * 250_000 + 4 * 33_333);

    await deleteIncomeSource(db, gone);
    const after = await month(db);
    expect(after.income).toBe(before.income - 4 * 33_333);
    expect(after.spending).toBe(before.spending);
    expect((await listIncomeSources(db)).map((s) => s.id)).toEqual([keep]);
    expect((await countedTransactions(db, DEC.from, DEC.to)).some((r) => r.fromIncome === 'Side gig')).toBe(false);
    // Deleting it again is harmless.
    await deleteIncomeSource(db, gone);
    expect(await month(db)).toEqual(after);
  });
});

describe('deleting a category', () => {
  it('sends its transactions back to Review, removes its rules, and keeps the totals', async () => {
    const db = await testDb();
    await createCategory(db, { name: 'Pets', kind: 'expense', area: 'personal', emoji: '🐶' });
    const pets = await topId(db, 'Pets');
    const [card] = await db.insert(accounts).values({ name: 'Card', type: 'credit_card' }).returning({ id: accounts.id });
    const [hidden] = await db.insert(accounts).values({ name: 'Old', type: 'credit_card', hidden: true }).returning({ id: accounts.id });
    await db.insert(transactions).values([
      { accountId: card!.id, date: '2026-12-02', amountCents: -4_599, name: 'CHEWY.COM' },
      { accountId: card!.id, date: '2026-12-09', amountCents: -12_000, name: 'VET CLINIC', categoryId: pets, categorizedBy: 'user' },
      { accountId: card!.id, date: '2026-12-10', amountCents: -1_000, name: 'Lunch' },
      // A hidden account's rows never show in Review.
      { accountId: hidden!.id, date: '2026-12-11', amountCents: -700, name: 'Pet store', categoryId: pets },
    ]);
    expect(await createRule(db, 'chewy', pets)).toBe(1);
    expect(await reviewCount(db)).toBe(1);
    const before = await month(db);
    expect(before.spending).toBe(4_599 + 12_000 + 1_000);

    await deleteCategory(db, pets);
    expect(await db.select().from(categories).where(eq(categories.id, pets))).toEqual([]);
    const rows = await db.select({ name: transactions.name, c: transactions.categoryId }).from(transactions);
    expect(rows.every((r) => r.c === null)).toBe(true);
    // CHEWY and VET CLINIC join Lunch in Review; the hidden one doesn't count.
    expect(await reviewCount(db)).toBe(3);
    expect(await listRules(db)).toEqual([]);
    // Money out without a category is still personal spending: nothing moves.
    const after = await month(db);
    expect({ spending: after.spending, personal: after.personal, net: after.net }).toEqual({ spending: before.spending, personal: before.spending, net: before.net });
  });

  it('a property takes its own categories with it, and an income source using one keeps going', async () => {
    const db = await testDb();
    const property = await addProperty(db, 'Elm St');
    const children = await db.select().from(categories).where(eq(categories.parentId, property));
    const rent = children.find((c) => c.name === 'Rent')!;
    const [checking] = await db.insert(accounts).values({ name: 'Checking', type: 'checking' }).returning({ id: accounts.id });
    await db.insert(transactions).values({ accountId: checking!.id, date: '2026-12-01', amountCents: 180_000, name: 'Tenant rent', categoryId: rent.id });
    const source = await createIncomeSource(db, { name: 'Elm rent', amountCents: 180_000, frequency: 'monthly', startDate: '2026-12-01', endDate: null, categoryId: rent.id });

    await deleteCategory(db, property);
    expect(await db.select().from(categories).where(inArray(categories.id, children.map((c) => c.id)))).toEqual([]);
    expect((await db.select({ c: transactions.categoryId }).from(transactions))[0]!.c).toBeNull();
    expect(await reviewCount(db)).toBe(1);
    const [s] = await db.select().from(incomeSources).where(eq(incomeSources.id, source));
    expect(s).toMatchObject({ categoryId: null, enabled: true });
  });
});

describe('deleting a rule', () => {
  it('leaves what it already filed, and later hand entries are no longer filed by it', async () => {
    const db = await testDb();
    const coffee = await topId(db, 'Coffee');
    const checking = await addManualAccount(db, { name: 'Rewards Checking', institutionName: 'Bank', mask: '3333', type: 'checking' });
    const entry = { kind: 'expense' as const, amountCents: 575, date: '2026-12-10', description: 'Blue Bottle', accountId: checking, categoryId: null };
    await createRule(db, 'blue bottle', coffee);
    const filed = await addManualTransaction(db, entry);
    const [rule] = await db.select().from(rules);
    await deleteRule(db, rule!.id);
    const later = await addManualTransaction(db, { ...entry, date: '2026-12-15' });
    const byId = new Map((await db.select().from(transactions)).map((t) => [t.id, t]));
    expect(byId.get(filed)).toMatchObject({ categoryId: coffee, categorizedBy: 'rule' });
    expect(byId.get(later)).toMatchObject({ categoryId: null, categorizedBy: null });
  });
});

describe('deleting a mortgage', () => {
  beforeEach(() => pinToday('2026-12-20'));
  afterEach(() => vi.useRealTimers());

  it('takes its estimated payments off Cash flow, exactly, and its loan account with it', async () => {
    const db = await testDb();
    const id = await createMortgage(db, {
      name: 'Home mortgage', lender: null, ratePercent: 6, paymentCents: 150_000, escrowCents: 0, paymentDay: 1,
      balanceCents: 30_000_000, balanceDate: '2026-09-15', propertyId: null,
    });
    const [card] = await db.insert(accounts).values({ name: 'Card', type: 'credit_card' }).returning({ id: accounts.id });
    await db.insert(transactions).values({ accountId: card!.id, date: '2026-12-05', amountCents: -2_500, name: 'Lunch' });
    const before = await month(db);
    const estimates = (await countedTransactions(db, DEC.from, DEC.to)).filter((r) => r.fromMortgage === 'Home mortgage');
    expect(estimates.map((r) => [r.date, r.cents, r.fixedCost])).toEqual([['2026-12-01', 150_000, true]]);
    expect(before.spending).toBe(150_000 + 2_500);

    await deleteMortgage(db, id);
    const after = await month(db);
    expect(after.spending).toBe(before.spending - 150_000);
    expect(after.fixed).toBe(before.fixed - 150_000);
    expect(after.income).toBe(before.income);
    expect(await listMortgages(db)).toEqual([]);
    expect(await db.select().from(loanDetails)).toEqual([]);
    expect((await db.select({ id: accounts.id }).from(accounts)).map((a) => a.id)).toEqual([card!.id]);
    await expect(deleteMortgage(db, id)).rejects.toThrow(/no longer exists/);
  });
});
