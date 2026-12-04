import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { savedReports } from '@/db/schema';
import { countedTransactions } from './data';

/** Every transaction Cash flow counts, one row each: the same rows flows() adds up (see countedTransactions). */
export const reportRows = countedTransactions;

export async function listSavedReports(db: Db) {
  return db.select().from(savedReports).orderBy(asc(savedReports.name), asc(savedReports.id));
}

export async function saveReport(db: Db, name: string, query: string) {
  const clean = query.startsWith('?') || query === '' ? query : `?${query}`;
  const [row] = await db.insert(savedReports).values({ name, query: clean }).returning({ id: savedReports.id });
  return row!.id;
}

export async function deleteSavedReport(db: Db, id: number) {
  await db.delete(savedReports).where(eq(savedReports.id, id));
}
