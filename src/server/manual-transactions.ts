import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { accounts, categories, merchantFlags, transactions } from '@/db/schema';
import { clearSplits } from './receipts';
import { matchFlags } from './categorize';
import { statementAccounts } from './statement-import';

/**
 * Income or spending you type in yourself (bug #29): a one-time paycheck or bonus deposited where
 * Tally can't see it (Amex Rewards Checking), or a cash purchase. Saved as an ordinary transaction
 * with source 'manual' ("Added by hand"), so Cash flow, Home, Reports and Forecast count it through
 * `countedTransactions` like any other, and a matching Income-tab estimate stops counting.
 *
 * Only accounts Plaid doesn't connect take these, so the bank can never send a second copy of the
 * same money. "Cash" is a by-hand account Tally creates the first time it's picked.
 */

export const CASH_ACCOUNT_NAME = 'Cash';
/** Stands in for the Cash account before it exists. */
export const CASH_CHOICE = 0;

export type ManualEntryInput = {
  kind: 'income' | 'expense';
  /** Positive; the sign comes from `kind`. */
  amountCents: number;
  date: string;
  description: string;
  /** An account from `manualEntryAccounts`, or CASH_CHOICE. */
  accountId: number;
  categoryId: number | null;
  notes?: string | null;
};

/** Where a hand-entered transaction can go: accounts Plaid doesn't connect, plus Cash. */
export async function manualEntryAccounts(db: Db) {
  const list = (await statementAccounts(db)).filter((a) => a.type !== 'loan');
  const hasCash = list.some((a) => a.name.toLowerCase() === CASH_ACCOUNT_NAME.toLowerCase() && !a.mask);
  return [
    ...list.map((a) => ({ id: a.id, name: a.name, mask: a.mask, institutionName: a.institutionName, type: a.type })),
    ...(hasCash ? [] : [{ id: CASH_CHOICE, name: CASH_ACCOUNT_NAME, mask: null, institutionName: null, type: 'other' as const }]),
  ];
}
export type ManualEntryAccount = Awaited<ReturnType<typeof manualEntryAccounts>>[number];

async function cashAccountId(db: Db): Promise<number> {
  const [existing] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(isNull(accounts.plaidAccountId), isNull(accounts.mask), sql`lower(${accounts.name}) = ${CASH_ACCOUNT_NAME.toLowerCase()}`));
  if (existing) return existing.id;
  const [row] = await db.insert(accounts).values({ name: CASH_ACCOUNT_NAME, type: 'other', balanceCents: 0 }).returning({ id: accounts.id });
  return row!.id;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Checks the input and works out the row's fields (shared by add and edit). */
async function entryFields(db: Db, input: ManualEntryInput, currentAccountId?: number) {
  const description = input.description.trim();
  if (!description) throw new Error('Describe it, for example Bonus or Farmers market');
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error('Enter an amount above zero');
  if (!ISO.test(input.date) || Number.isNaN(Date.parse(`${input.date}T00:00:00Z`))) throw new Error('Pick a date');
  let accountId = input.accountId;
  if (accountId === CASH_CHOICE) accountId = await cashAccountId(db);
  else if (accountId !== currentAccountId && !(await manualEntryAccounts(db)).some((a) => a.id === accountId))
    throw new Error('Pick an account that is not connected through Plaid, or Cash, so the bank never sends it twice.');
  if (input.categoryId !== null) {
    const [c] = await db.select({ kind: categories.kind, parentId: categories.parentId }).from(categories).where(eq(categories.id, input.categoryId));
    if (!c) throw new Error('That category no longer exists');
    if (c.kind === 'group') throw new Error('Pick a category under the property, not the property itself');
    if (c.kind !== input.kind && c.kind !== 'transfer') throw new Error(input.kind === 'income' ? 'Pick an income category' : 'Pick a spending category');
  }
  return {
    accountId,
    date: input.date,
    amountCents: input.kind === 'income' ? input.amountCents : -input.amountCents,
    name: description,
    merchant: description,
    categoryId: input.categoryId,
    categorizedBy: input.categoryId === null ? null : ('user' as const),
    ...(input.notes !== undefined && { notes: input.notes?.trim() || null }),
  };
}

/** Adds one hand-entered income or expense, remembering who added it, and returns its id. */
export async function addManualTransaction(db: Db, input: ManualEntryInput, userId: string | null = null): Promise<number> {
  const fields = await entryFields(db, input);
  const flags = matchFlags(await db.select().from(merchantFlags), fields.name);
  const [row] = await db
    .insert(transactions)
    .values({ ...fields, source: 'manual', createdBy: userId, ...flags })
    .returning({ id: transactions.id });
  return row!.id;
}

/**
 * Changes a transaction you added by hand (bug #22): amount, money in or out, date, description,
 * account, category. Who added it and when stay as they were. A receipt split no longer fits a new
 * amount, so it's undone.
 */
export async function updateManualTransaction(db: Db, id: number, input: ManualEntryInput) {
  const [row] = await db
    .select({ accountId: transactions.accountId, amountCents: transactions.amountCents })
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.source, 'manual')));
  if (!row) throw new Error('Only transactions you added by hand can be edited');
  const fields = await entryFields(db, input, row.accountId);
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await tx.update(transactions).set(fields).where(eq(transactions.id, id));
    if (fields.amountCents !== row.amountCents) await clearSplits(tx, id);
  });
}

/** Deletes a transaction you added by hand; bank, report and statement rows can't be deleted. */
export async function deleteManualTransaction(db: Db, id: number) {
  const done = await db
    .delete(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.source, 'manual')))
    .returning({ id: transactions.id });
  if (done.length === 0) throw new Error('Only transactions you added by hand can be deleted');
}
