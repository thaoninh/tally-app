import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, categories, plaidItems, transactions, user } from '@/db/schema';
import { splitEntered } from '@/lib/manual-entry';
import { summarize } from '@/lib/summary';
import { countedTransactions, flows, listTransactions } from './data';
import { createIncomeSource, manualDeposits } from './income';
import { addManualTransaction, CASH_CHOICE, deleteManualTransaction, manualEntryAccounts, updateManualTransaction } from './manual-transactions';
import { addManualAccount, applyStatementImport } from './statement-import';
import { readStatement } from '@/lib/statement-import';
import { testDb } from './test-db';

async function setup() {
  const db = await testDb();
  const checking = await addManualAccount(db, { name: 'Rewards Checking', institutionName: 'American Express', mask: '2684', type: 'checking' });
  const cats = await db.select().from(categories);
  const paycheck = cats.find((c) => c.kind === 'income' && c.area === 'job' && c.name === 'Paycheck')!;
  const spending = cats.find((c) => c.kind === 'expense' && c.area === 'personal')!;
  return { db, checking, paycheck, spending };
}

describe('income and spending you add by hand (bug #29)', () => {
  it('offers only accounts Plaid does not connect, plus Cash', async () => {
    const { db, checking } = await setup();
    const [item] = await db.insert(plaidItems).values({ itemId: 'i', accessToken: 'x', institutionName: 'Chase', kind: 'banking' }).returning({ id: plaidItems.id });
    const [plaid] = await db.insert(accounts).values({ plaidItemId: item!.id, plaidAccountId: 'p', name: 'Chase Checking', type: 'checking' }).returning({ id: accounts.id });
    expect((await manualEntryAccounts(db)).map((a) => [a.id, a.name])).toEqual([
      [checking, 'Rewards Checking'],
      [CASH_CHOICE, 'Cash'],
    ]);
    await expect(
      addManualTransaction(db, { kind: 'expense', amountCents: 100, date: '2026-11-30', description: 'x', accountId: plaid!.id, categoryId: null }),
    ).rejects.toThrow(/not connected through Plaid/);
  });

  it('counts a one-time paycheck as income on its date, and it covers the Income tab estimate', async () => {
    const { db, checking, paycheck } = await setup();
    await createIncomeSource(db, { name: 'My paycheck', amountCents: 412345, frequency: 'semimonthly', startDate: '2026-11-15', endDate: null, categoryId: null });
    expect((await manualDeposits(db, '2026-11-01', '2026-11-30', '2026-12-03')).map((d) => d.date)).toEqual(['2026-11-15', '2026-11-30']);

    const id = await addManualTransaction(db, {
      kind: 'income',
      amountCents: 412345,
      date: '2026-11-30',
      description: 'Salary',
      accountId: checking,
      categoryId: paycheck.id,
      notes: 'Missing from the Amex statement',
    });
    const [row] = await db.select().from(transactions).where(eq(transactions.id, id));
    expect(row).toMatchObject({ amountCents: 412345, source: 'manual', categorizedBy: 'user', categoryId: paycheck.id, name: 'Salary', date: '2026-11-30' });

    // The Nov 30 estimate is now covered, so the paycheck is counted once.
    expect((await manualDeposits(db, '2026-11-01', '2026-11-30', '2026-12-03')).map((d) => d.date)).toEqual(['2026-11-15']);
    const counted = await countedTransactions(db, '2026-11-30', '2026-11-30');
    expect(counted).toHaveLength(1);
    expect(counted[0]).toMatchObject({ id, kind: 'income', area: 'job', cents: 412345, source: 'manual' });
    expect(summarize(await flows(db, '2026-11-01', '2026-11-30')).job).toBe(412345 * 2);
  });

  it('adds a cash expense, creating the Cash account once', async () => {
    const { db, spending } = await setup();
    const base = { kind: 'expense' as const, amountCents: 2550, date: '2026-12-01', description: 'Farmers market', accountId: CASH_CHOICE, categoryId: spending.id };
    const first = await addManualTransaction(db, base);
    const second = await addManualTransaction(db, { ...base, amountCents: 1000 });
    const rows = await db.select().from(transactions);
    expect(rows.map((r) => r.amountCents).sort((a, b) => a - b)).toEqual([-2550, -1000]);
    expect(new Set(rows.map((r) => r.accountId)).size).toBe(1);
    const cash = (await manualEntryAccounts(db)).filter((a) => a.name === 'Cash');
    expect(cash).toHaveLength(1);
    expect(cash[0]!.id).not.toBe(CASH_CHOICE);
    const counted = await countedTransactions(db, '2026-12-01', '2026-12-01');
    expect(counted.map((r) => [r.id, r.kind, r.cents]).sort()).toEqual([
      [first, 'expense', 2550],
      [second, 'expense', 1000],
    ].sort());
  });

  it('checks the amount, description, date and category', async () => {
    const { db, checking, paycheck, spending } = await setup();
    const ok = { kind: 'income' as const, amountCents: 100, date: '2026-11-30', description: 'Gift', accountId: checking, categoryId: null };
    await expect(addManualTransaction(db, { ...ok, amountCents: 0 })).rejects.toThrow(/above zero/);
    await expect(addManualTransaction(db, { ...ok, description: '  ' })).rejects.toThrow(/Describe/);
    await expect(addManualTransaction(db, { ...ok, date: '2026-13-40' })).rejects.toThrow(/date/);
    await expect(addManualTransaction(db, { ...ok, categoryId: spending.id })).rejects.toThrow(/income category/);
    await expect(addManualTransaction(db, { ...ok, kind: 'expense', categoryId: paycheck.id })).rejects.toThrow(/spending category/);
  });

  it('deletes only rows added by hand', async () => {
    const { db, checking } = await setup();
    const id = await addManualTransaction(db, { kind: 'income', amountCents: 5000, date: '2026-11-30', description: 'Gift', accountId: checking, categoryId: null });
    const [bank] = await db.insert(transactions).values({ accountId: checking, date: '2026-11-29', amountCents: -100, name: 'X', source: 'statement' }).returning({ id: transactions.id });
    await expect(deleteManualTransaction(db, bank!.id)).rejects.toThrow(/by hand/);
    await deleteManualTransaction(db, id);
    expect((await db.select().from(transactions)).map((r) => r.id)).toEqual([bank!.id]);
  });

  it('a later statement does not add the same deposit a second time', async () => {
    const { db, checking } = await setup();
    await addManualTransaction(db, { kind: 'income', amountCents: 412345, date: '2026-11-30', description: 'Salary', accountId: checking, categoryId: null });
    const statement = readStatement(['Date,Description,Amount', '12/01/2026,PAYROLL DEPOSIT,4123.45', '12/02/2026,COFFEE,-4.50'].join('\n'));
    const result = await applyStatementImport(db, checking, statement, { chargesPositive: false });
    expect(result.inserted).toBe(1);
    expect((await db.select().from(transactions)).filter((r) => r.amountCents === 412345)).toHaveLength(1);
  });
});

describe('who added it, and editing it afterward (bug #22)', () => {
  async function withUser() {
    const s = await setup();
    await s.db.insert(user).values({ id: 'alex', name: 'Alex Salian', email: 'alex@example.com', emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
    return s;
  }

  it('remembers who added it, and lists their name with the row', async () => {
    const { db, checking, paycheck } = await withUser();
    const id = await addManualTransaction(db, { kind: 'income', amountCents: 800540, date: '2026-11-30', description: 'espp cancellation', accountId: checking, categoryId: paycheck.id }, 'alex');
    const [row] = await listTransactions(db, { ids: [id] });
    expect(row).toMatchObject({ source: 'manual', addedBy: 'Alex Salian' });
    expect(row!.createdAt).toBeInstanceOf(Date);
    // In the Cash flow drill-down it's a hand-entered row, apart from the bank's.
    const job = await listTransactions(db, { flow: { area: 'job', kind: 'income' }, from: '2026-11-01', to: '2026-11-30' });
    expect(splitEntered(job).entered.map((r) => r.id)).toEqual([id]);
  });

  it('edits the amount, description, date, direction and category, keeping who added it', async () => {
    const { db, checking, paycheck, spending } = await withUser();
    const id = await addManualTransaction(db, { kind: 'income', amountCents: 800500, date: '2026-11-30', description: 'espp', accountId: checking, categoryId: paycheck.id }, 'alex');
    await updateManualTransaction(db, id, { kind: 'income', amountCents: 800540, date: '2026-12-01', description: 'ESPP cancellation refund', accountId: checking, categoryId: null });
    let [row] = await db.select().from(transactions).where(eq(transactions.id, id));
    expect(row).toMatchObject({ amountCents: 800540, date: '2026-12-01', name: 'ESPP cancellation refund', merchant: 'ESPP cancellation refund', categoryId: null, categorizedBy: null, createdBy: 'alex', source: 'manual' });

    await updateManualTransaction(db, id, { kind: 'expense', amountCents: 1200, date: '2026-12-01', description: 'Lunch', accountId: CASH_CHOICE, categoryId: spending.id });
    [row] = await db.select().from(transactions).where(eq(transactions.id, id));
    expect(row).toMatchObject({ amountCents: -1200, categoryId: spending.id, categorizedBy: 'user' });
    expect(row!.accountId).not.toBe(checking);

    await expect(updateManualTransaction(db, id, { kind: 'expense', amountCents: 0, date: '2026-12-01', description: 'Lunch', accountId: CASH_CHOICE, categoryId: null })).rejects.toThrow(/above zero/);
  });

  it('refuses to edit bank, report or statement rows', async () => {
    const { db, checking } = await withUser();
    const [bank] = await db.insert(transactions).values({ accountId: checking, date: '2026-11-29', amountCents: -100, name: 'X', source: 'statement' }).returning({ id: transactions.id });
    await expect(updateManualTransaction(db, bank!.id, { kind: 'expense', amountCents: 5, date: '2026-11-29', description: 'Y', accountId: checking, categoryId: null })).rejects.toThrow(/by hand/);
  });
});
