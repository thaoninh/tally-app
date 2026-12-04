import { desc } from 'drizzle-orm';
import type { Db } from '@/db';
import { appEvents } from '@/db/schema';

/** Keeps a problem for later (the server log only lasts minutes). Never store secrets here. */
export async function recordEvent(db: Db, kind: string, message: string, details?: Record<string, unknown>) {
  console.error(`[${kind}] ${message}`, details ?? '');
  await db.insert(appEvents).values({ kind, message: message.slice(0, 500), details: details ? JSON.stringify(details).slice(0, 2000) : null });
}

export async function recentEvents(db: Db, limit = 20) {
  return db.select().from(appEvents).orderBy(desc(appEvents.createdAt)).limit(limit);
}
