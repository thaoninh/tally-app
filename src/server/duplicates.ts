import { and, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import type { Db } from '@/db';
import { accountLabel, accounts, transactions } from '@/db/schema';
import { duplicateGroupOf } from '@/lib/account-names';
import { duplicateIds } from '@/lib/duplicates';
import { addDays } from '@/lib/predictions';

/** How far back Transactions → Possible duplicates looks. */
export const DUPLICATE_LOOKBACK_DAYS = 180;

/**
 * The transactions that look like a second copy of another (QA 2026-12-17 #18): both halves of
 * each likely pair from the last six months on visible accounts, newest pair first. Same test as
 * the warning when you add one by hand (`isLikelyDuplicate`).
 */
export async function likelyDuplicateIds(db: Db, today: string): Promise<number[]> {
  const rows = await db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      date: transactions.date,
      amountCents: transactions.amountCents,
      name: transactions.name,
      merchant: transactions.merchant,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(and(eq(accounts.hidden, false), gte(transactions.date, addDays(today, -DUPLICATE_LOOKBACK_DAYS))));
  return duplicateIds(rows);
}

/* ---------- Accounts that look listed twice (Accounts' "Possible duplicate") ---------- */

/** Accounts someone marked "Not a duplicate". */
export async function notDuplicateIds(db: Db): Promise<Set<number>> {
  const rows = await db.select({ id: accounts.id }).from(accounts).where(isNotNull(accounts.notDuplicateAt));
  return new Set(rows.map((r) => r.id));
}

/**
 * "Not a duplicate" on a flagged account (QA 2026-12-18 B8): marks every shown account in its
 * group, so the flag stays gone until another copy turns up. Returns the accounts it marked (the
 * ones not marked already), which is what Undo clears.
 */
export async function dismissAccountDuplicate(db: Db, accountId: number, reason: string | null, now = new Date()): Promise<number[]> {
  const shown = await db
    .select({ id: accounts.id, name: accountLabel, institutionName: accounts.institutionName, mask: accounts.mask, type: accounts.type })
    .from(accounts)
    .where(eq(accounts.hidden, false));
  const dismissed = await notDuplicateIds(db);
  const group = duplicateGroupOf(shown, accountId, dismissed);
  if (!group) throw new Error('That account isn’t flagged as a possible duplicate any more. Reload the page.');
  const marking = group.filter((id) => !dismissed.has(id));
  await db
    .update(accounts)
    .set({ notDuplicateAt: now, notDuplicateReason: reason?.trim().slice(0, 200) || null })
    .where(inArray(accounts.id, marking));
  return marking;
}

/** Undo for dismissAccountDuplicate: those accounts can be flagged again. */
export async function undoDismissAccountDuplicate(db: Db, accountIds: number[]) {
  if (accountIds.length === 0) return;
  await db.update(accounts).set({ notDuplicateAt: null, notDuplicateReason: null }).where(inArray(accounts.id, accountIds));
}
