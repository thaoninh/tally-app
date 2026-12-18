import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '@/db';
import { appEvents } from '@/db/schema';

/** Keeps a problem for later (the server log only lasts minutes). Never store secrets here. */
export async function recordEvent(db: Db, kind: string, message: string, details?: Record<string, unknown>) {
  console.error(`[${kind}] ${message}`, details ?? '');
  await db.insert(appEvents).values({ kind, message: message.slice(0, 500), details: details ? JSON.stringify(details).slice(0, 2000) : null });
}

/** Settings → Recent problems: the newest ones nobody dismissed. */
export async function recentEvents(db: Db, limit = 20) {
  return db.select().from(appEvents).where(isNull(appEvents.dismissedAt)).orderBy(desc(appEvents.createdAt), desc(appEvents.id)).limit(limit);
}

/**
 * Dismisses problems from Recent problems (QA 2026-12-18 B8): the ones listed, or every one still
 * showing when `ids` is 'all'. They're kept, marked with this moment, which is what Undo passes back.
 */
export async function dismissEvents(db: Db, ids: number[] | 'all', now = new Date()): Promise<{ count: number; at: string }> {
  const open = isNull(appEvents.dismissedAt);
  if (ids !== 'all' && ids.length === 0) return { count: 0, at: now.toISOString() };
  const rows = await db
    .update(appEvents)
    .set({ dismissedAt: now })
    .where(ids === 'all' ? open : and(open, inArray(appEvents.id, ids)))
    .returning({ id: appEvents.id });
  return { count: rows.length, at: now.toISOString() };
}

/** Undo for dismissEvents: brings back the problems dismissed at that moment. */
export async function restoreEvents(db: Db, at: string) {
  await db.update(appEvents).set({ dismissedAt: null }).where(eq(appEvents.dismissedAt, new Date(at)));
}
