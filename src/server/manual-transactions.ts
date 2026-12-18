import { and, between, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { accountLabel, accounts, categories, merchantFlags, rules, transactions } from '@/db/schema';
import { AMOUNT_TOO_BIG, amountTooBig } from '@/lib/amount-limit';
import { DUPLICATE_DAYS, isLikelyDuplicate } from '@/lib/duplicates';
import { todayIso } from '@/lib/format';
import { entryDateProblem } from '@/lib/manual-entry';
import { addDays } from '@/lib/predictions';
import { clearSplits } from './receipts';
import { matchFlags, matchRule } from './categorize';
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

/**
 * Where a hand-entered transaction can go: accounts Plaid doesn't connect, plus Cash. Each says when
 * income and spending were last added to it by hand, so the form can start on the account used last
 * (`defaultEntryAccount`).
 */
export async function manualEntryAccounts(db: Db) {
  const list = (await statementAccounts(db)).filter((a) => a.type !== 'loan');
  const hasCash = list.some((a) => a.name.toLowerCase() === CASH_ACCOUNT_NAME.toLowerCase() && !a.mask);
  const last = await db
    .select({
      accountId: transactions.accountId,
      income: sql<string | null>`max(case when ${transactions.amountCents} > 0 then ${transactions.createdAt} end)`,
      expense: sql<string | null>`max(case when ${transactions.amountCents} < 0 then ${transactions.createdAt} end)`,
    })
    .from(transactions)
    .where(eq(transactions.source, 'manual'))
    .groupBy(transactions.accountId);
  const at = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string).toISOString());
  const lastBy = new Map(last.map((r) => [r.accountId, { lastIncomeAt: at(r.income), lastExpenseAt: at(r.expense) }]));
  return [
    ...list.map((a) => ({
      id: a.id,
      name: a.name,
      mask: a.mask,
      institutionName: a.institutionName,
      type: a.type,
      lastIncomeAt: lastBy.get(a.id)?.lastIncomeAt ?? null,
      lastExpenseAt: lastBy.get(a.id)?.lastExpenseAt ?? null,
    })),
    ...(hasCash
      ? []
      : [{ id: CASH_CHOICE, name: CASH_ACCOUNT_NAME, mask: null, institutionName: null, type: 'other' as const, lastIncomeAt: null, lastExpenseAt: null }]),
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

/** The checks that need no database: description, amount and date. Returns the trimmed description. */
function checkEntry(input: ManualEntryInput, today = todayIso()): string {
  const description = input.description.trim();
  if (!description) throw new Error('Describe it, for example Bonus or Farmers market');
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error('Enter an amount above zero');
  // Checked here too, not only in the form: Ask Tally's cards save through this function.
  if (amountTooBig(input.amountCents)) throw new Error(AMOUNT_TOO_BIG);
  const dateProblem = entryDateProblem(input.date, today);
  if (dateProblem) throw new Error(dateProblem);
  return description;
}

/** Checks the input and works out the row's fields (shared by add and edit). */
async function entryFields(db: Db, input: ManualEntryInput, currentAccountId?: number) {
  const description = checkEntry(input);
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

/**
 * The category a merchant rule gives a hand entry left without one (QA 2026-12-17 #16), the same
 * rules a bank sync or statement import uses. Only a category of the entry's kind (or a transfer)
 * counts, so a spending rule never files a deposit as spending.
 */
async function ruleCategory(db: Db, kind: ManualEntryInput['kind'], text: string, accountId: number): Promise<number | null> {
  const rule = matchRule(await db.select().from(rules), text, accountId);
  if (!rule) return null;
  const [c] = await db.select({ kind: categories.kind }).from(categories).where(eq(categories.id, rule.categoryId));
  return c && (c.kind === kind || c.kind === 'transfer') ? rule.categoryId : null;
}

/**
 * Adds one hand-entered income or expense, remembering who added it, and returns its id. A category
 * you picked always wins; left blank, a matching merchant rule files it.
 */
export async function addManualTransaction(db: Db, input: ManualEntryInput, userId: string | null = null): Promise<number> {
  const fields = await entryFields(db, input);
  const flags = matchFlags(await db.select().from(merchantFlags), fields.name);
  const byRule = fields.categoryId === null ? await ruleCategory(db, input.kind, fields.name, fields.accountId) : null;
  const [row] = await db
    .insert(transactions)
    .values({
      ...fields,
      ...(byRule !== null && { categoryId: byRule, categorizedBy: 'rule' as const }),
      source: 'manual',
      createdBy: userId,
      ...flags,
    })
    .returning({ id: transactions.id });
  return row!.id;
}

export type PossibleDuplicate = { id: number; date: string; amountCents: number; name: string; accountName: string };

/**
 * A transaction already saved that this hand entry looks like a second copy of (QA 2026-12-17 #18):
 * same account and amount, a day apart at most, a description that reads alike (`isLikelyDuplicate`,
 * the same test as Transactions → Possible duplicates). Null when there's none.
 */
export async function findManualDuplicate(db: Db, input: ManualEntryInput, ignoreId?: number): Promise<PossibleDuplicate | null> {
  let accountId = input.accountId;
  if (accountId === CASH_CHOICE) {
    const [cash] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(isNull(accounts.plaidAccountId), isNull(accounts.mask), sql`lower(${accounts.name}) = ${CASH_ACCOUNT_NAME.toLowerCase()}`));
    if (!cash) return null;
    accountId = cash.id;
  }
  const amountCents = input.kind === 'income' ? input.amountCents : -input.amountCents;
  const description = input.description.trim();
  const near = await db
    .select({ id: transactions.id, date: transactions.date, amountCents: transactions.amountCents, name: transactions.name, merchant: transactions.merchant, accountId: transactions.accountId, accountName: accountLabel })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.amountCents, amountCents),
        between(transactions.date, addDays(input.date, -DUPLICATE_DAYS), addDays(input.date, DUPLICATE_DAYS)),
      ),
    );
  const entry = { accountId, date: input.date, amountCents, name: description, merchant: description };
  const match = near.find((r) => r.id !== ignoreId && isLikelyDuplicate(entry, r));
  return match ? { id: match.id, date: match.date, amountCents: match.amountCents, name: match.merchant?.trim() || match.name, accountName: match.accountName } : null;
}

/**
 * Saves a hand entry from the form: unless `confirmDuplicate`, an entry that looks like one already
 * saved isn't added and the existing one comes back instead, so the form can ask "Save anyway?".
 */
export async function saveManualEntry(
  db: Db,
  input: ManualEntryInput,
  userId: string | null,
  confirmDuplicate = false,
): Promise<{ id: number; duplicate: null } | { id: null; duplicate: PossibleDuplicate }> {
  if (!confirmDuplicate) {
    // Check the input first, so a bad date or amount reads as that, not as a duplicate.
    checkEntry(input);
    const duplicate = await findManualDuplicate(db, input);
    if (duplicate) return { id: null, duplicate };
  }
  return { id: await addManualTransaction(db, input, userId), duplicate: null };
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
