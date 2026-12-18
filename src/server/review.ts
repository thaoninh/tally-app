import { and, desc, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import type { Db } from '@/db';
import { accounts, categories, rules, transactions } from '@/db/schema';
import { addDays } from '@/lib/predictions';
import { fitsSign, suggestFromHistory } from '@/lib/review';
import { guessCategory, matchRule } from './categorize';

/** How far back the Review queue looks for how you filed a merchant before. */
const HISTORY_DAYS = 400;

/**
 * The category to suggest for each transaction waiting in Review (QA 2026-12-17 #25), by
 * transaction id: a merchant rule first, then the category you used most for the same merchant,
 * then Plaid's category or a card benefit (`guessCategory`, the same mapping sync uses). Only a
 * category that fits the money's direction (or a transfer) is suggested.
 */
export async function reviewSuggestions(
  db: Db,
  rows: { id: number; date: string; name: string; merchant: string | null; amountCents: number; accountId: number }[],
  today: string,
): Promise<Record<number, number>> {
  if (rows.length === 0) return {};
  const [cats, ruleRows, extra, history] = await Promise.all([
    db.select({ id: categories.id, name: categories.name, kind: categories.kind }).from(categories),
    db.select().from(rules),
    db
      .select({ id: transactions.id, plaidCategory: transactions.plaidCategory, accountType: accounts.type })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(inArray(transactions.id, rows.map((r) => r.id))),
    db
      .select({ merchant: transactions.merchant, name: transactions.name, amountCents: transactions.amountCents, categoryId: transactions.categoryId })
      .from(transactions)
      .where(and(isNotNull(transactions.categoryId), gte(transactions.date, addDays(today, -HISTORY_DAYS))))
      .orderBy(desc(transactions.date), desc(transactions.id)),
  ]);
  const kindOf = new Map(cats.map((c) => [c.id, c.kind]));
  const byName = new Map(cats.filter((c) => c.kind !== 'group').map((c) => [c.name.toLowerCase(), c.id]));
  const more = new Map(extra.map((e) => [e.id, e]));
  const filed = history.flatMap((h) => (h.categoryId === null ? [] : [{ ...h, categoryId: h.categoryId }]));
  const fits = (id: number | null, amountCents: number) => {
    const kind = id === null ? undefined : kindOf.get(id);
    return kind !== undefined && fitsSign(kind, amountCents);
  };
  const out: Record<number, number> = {};
  for (const row of rows) {
    const text = `${row.merchant ?? ''} ${row.name}`;
    const rule = matchRule(ruleRows, text, row.accountId)?.categoryId ?? null;
    const past = suggestFromHistory(row, filed, kindOf);
    const info = more.get(row.id);
    const guess = info
      ? guessCategory({ text, amountCents: row.amountCents, accountId: row.accountId, accountType: info.accountType, plaidDetailed: info.plaidCategory, rules: [], categoryIdByName: byName }).categoryId
      : null;
    const pick = [rule, past, guess].find((id) => fits(id, row.amountCents));
    if (pick !== undefined && pick !== null) out[row.id] = pick;
  }
  return out;
}
