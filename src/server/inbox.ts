import { and, count, desc, eq, gt, gte, isNull, like, lt, lte } from 'drizzle-orm';
import type { Db } from '@/db';
import { notifications, transactions, userSettings } from '@/db/schema';

/** The in-app list of notifications: one person's newest first. */
export async function listNotifications(db: Db, userId: string, limit = 100) {
  return db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(limit);
}

export async function unreadNotifications(db: Db, userId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(row?.n ?? 0);
}

export async function markNotificationRead(db: Db, userId: string, id: number, read = true) {
  await db
    .update(notifications)
    .set({ readAt: read ? new Date() : null })
    .where(and(eq(notifications.userId, userId), eq(notifications.id, id)));
}

export async function markAllNotificationsRead(db: Db, userId: string) {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
}

/** How far before a notice its refresh can have started; a full refresh takes well under this. */
const REFRESH_WINDOW_MS = 10 * 60 * 1000;
/** Matches RECENT_DAYS in notify.ts: older history never made it into a notice. */
const RECENT_DAYS = 7;

/**
 * The transactions an older "N new transactions" or "N large charges" notice was about. Notices saved
 * before bug #21 kept no ids, so this finds the rows that refresh added: created in the minutes
 * before the notice (and after the previous notice of the same kind), dated within the last week.
 * Newer notices link straight to their ids, see transactionsLink.
 */
export async function transactionIdsForNotice(db: Db, userId: string, noticeId: number): Promise<number[] | null> {
  const [notice] = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.id, noticeId)));
  const kind = notice?.tag === 'new' || notice?.tag === 'large' ? notice.tag : null;
  if (!notice || !kind) return null;
  const [previous] = await db
    .select({ createdAt: notifications.createdAt })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), like(notifications.tag, `${kind}%`), lt(notifications.id, notice.id)))
    .orderBy(desc(notifications.id))
    .limit(1);
  const windowStart = new Date(Math.max(notice.createdAt.getTime() - REFRESH_WINDOW_MS, previous?.createdAt.getTime() ?? 0));
  const since = new Date(notice.createdAt.getTime() - RECENT_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const where = [gt(transactions.createdAt, windowStart), lte(transactions.createdAt, notice.createdAt), gte(transactions.date, since)];
  if (kind === 'large') {
    const [prefs] = await db.select({ cents: userSettings.notifyLargeChargeCents }).from(userSettings).where(eq(userSettings.userId, userId));
    where.push(lte(transactions.amountCents, -(prefs?.cents ?? 50000)));
  }
  const rows = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(...where, eq(transactions.source, 'plaid')))
    .orderBy(desc(transactions.date), desc(transactions.id));
  return rows.map((r) => r.id);
}
