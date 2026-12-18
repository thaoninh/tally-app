import { sql } from 'drizzle-orm';
import type { Db } from '@/db';

/** The date of each account's latest transaction (accounts with none aren't in the map). */
export async function lastTransactionDates(db: Db): Promise<Map<number, string>> {
  const result = (await db.execute(sql`
    select account_id, to_char(max(date), 'YYYY-MM-DD') as last
    from transactions
    group by account_id`)) as unknown as { rows: { account_id: number; last: string }[] };
  return new Map(result.rows.map((r) => [Number(r.account_id), r.last]));
}
