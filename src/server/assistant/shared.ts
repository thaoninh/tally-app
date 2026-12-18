import { and, desc, eq } from 'drizzle-orm';
import { transactions } from '@/db/schema';
import { categoryLabel } from '@/lib/categories';
import { AREA_LABELS, money, shortDate } from '@/lib/format';
import { addDays, parseDate, parsePeriod } from '@/lib/assistant/dates';
import type { Find } from '@/lib/assistant/draft';
import { bestMatches, nameScore, normalize, sameName } from '@/lib/assistant/match';
import { entryCategoryGroups } from '@/lib/manual-entry';
import { listAccounts, listCategories, listTransactions, type CategoryRow, type TransactionRow } from '../data';
import { manualEntryAccounts, type ManualEntryAccount } from '../manual-transactions';
import type { CategoryGroups, Choices, Ctx, Line, Proposal, Reply } from './types';

/** Looks something up once per card. */
export function memo<T>(ctx: Ctx, key: string, load: () => Promise<T>): Promise<T> {
  if (!ctx.memo.has(key)) ctx.memo.set(key, load());
  return ctx.memo.get(key) as Promise<T>;
}

export const categoriesOf = (ctx: Ctx) => memo(ctx, 'categories', () => listCategories(ctx.db));
export const entryAccountsOf = (ctx: Ctx) => memo(ctx, 'entryAccounts', () => manualEntryAccounts(ctx.db));

export const accountText = (a: Pick<ManualEntryAccount, 'name' | 'mask' | 'institutionName'>) =>
  `${a.name}${a.mask ? ` ••${a.mask}` : ''}${a.institutionName ? ` · ${a.institutionName}` : ''}`;

export const signedMoney = (cents: number) => `${cents > 0 ? '+' : ''}${money(cents)}`;

/** "Property 1 · Rent", or "No category". */
export async function categoryName(ctx: Ctx, id: number | null): Promise<string> {
  if (id === null) return 'No category';
  const all = await categoriesOf(ctx);
  const byId = new Map(all.map((c) => [c.id, c]));
  const c = byId.get(id);
  return c ? categoryLabel(c, byId) : 'No category';
}

/** Every category you can file something under (not property headings), labelled for the prompt and menus. */
export async function fileableCategories(ctx: Ctx) {
  const all = await categoriesOf(ctx);
  const byId = new Map(all.map((c) => [c.id, c]));
  return all.filter((c) => c.kind !== 'group').map((c) => ({ ...c, label: categoryLabel(c, byId) }));
}

/** Menus of categories: one kind's (adding an entry) or every kind's (filing a transaction). */
export async function categoryGroups(ctx: Ctx, kind?: 'income' | 'expense'): Promise<CategoryGroups> {
  const all = await categoriesOf(ctx);
  if (kind) return entryCategoryGroups(all, kind);
  const transfers = (await fileableCategories(ctx)).filter((c) => c.kind === 'transfer');
  return [
    ...entryCategoryGroups(all, 'expense').map((g) => ({ ...g, area: `${g.area} spending` })),
    ...entryCategoryGroups(all, 'income').map((g) => ({ ...g, area: `${g.area} income` })),
    ...(transfers.length ? [{ area: 'Transfers', options: transfers.map((c) => ({ id: c.id, label: `${c.emoji} ${c.label}` })) }] : []),
  ];
}

/**
 * The category Gemini picked (by id) or named, checked: it exists, isn't a property heading, and is
 * of the right kind when one is given. Null when nothing fits.
 */
export async function resolveCategory(
  ctx: Ctx,
  want: { categoryId?: number; category?: string },
  kind?: 'income' | 'expense',
): Promise<number | null> {
  const fits = (c: CategoryRow) => c.kind !== 'group' && (!kind || c.kind === kind || c.kind === 'transfer');
  const all = await fileableCategories(ctx);
  const byId = all.find((c) => c.id === want.categoryId);
  const [byName] = want.category ? bestMatches(want.category, all.filter(fits), (c) => [c.label, c.name], 0.6) : [];
  // The name is the person's own word; an id Gemini picked that names something else loses to it.
  if (byId && fits(byId) && (!byName || byName.id === byId.id || nameScore(want.category!, byId.label) >= 0.6)) return byId.id;
  return byName?.id ?? null;
}

/** The Paycheck category, the usual one for income. */
export async function paycheckId(ctx: Ctx): Promise<number | null> {
  const all = await categoriesOf(ctx);
  return all.find((c) => c.kind === 'income' && c.area === 'job' && c.name === 'Paycheck')?.id ?? null;
}

/**
 * The account a hand entry goes in: the one named, else the one this person used last, else the
 * usual default. `refused` names an account the person asked for that Plaid connects.
 */
export async function pickEntryAccount(
  ctx: Ctx,
  hint: string | undefined,
  kind: 'income' | 'expense',
  defaultPick: (accounts: ManualEntryAccount[], kind: 'income' | 'expense') => number | null,
): Promise<{ id: number | null; refused?: string }> {
  const options = await entryAccountsOf(ctx);
  if (hint) {
    const [best] = bestMatches(hint, options, (a) => [a.name, accountText(a), `${a.institutionName ?? ''} ${a.name}`], 0.6);
    if (best) return { id: best.id };
    const all = await listAccounts(ctx.db);
    const [plaid] = bestMatches(hint, all, (a) => [a.name, a.nickname ?? '', `${a.institutionName ?? ''} ${a.name}`], 0.6);
    if (plaid) return { id: await lastOrDefault(ctx, options, kind, defaultPick), refused: plaid.nickname ?? plaid.name };
  }
  return { id: await lastOrDefault(ctx, options, kind, defaultPick) };
}

async function lastOrDefault(
  ctx: Ctx,
  options: ManualEntryAccount[],
  kind: 'income' | 'expense',
  defaultPick: (accounts: ManualEntryAccount[], kind: 'income' | 'expense') => number | null,
) {
  const recent = await ctx.db
    .select({ accountId: transactions.accountId, amountCents: transactions.amountCents })
    .from(transactions)
    .where(and(eq(transactions.source, 'manual'), eq(transactions.createdBy, ctx.userId)))
    .orderBy(desc(transactions.createdAt), desc(transactions.id))
    .limit(20);
  const last = recent.find((r) => (kind === 'income') === r.amountCents > 0 && options.some((a) => a.id === r.accountId));
  if (last) return last.accountId;
  return defaultPick(options, kind);
}

/* ---------- Finding the transactions a request is about ---------- */

/** Most rows one card changes at once. */
export const MAX_TARGETS = 500;
/** How far back to look for "the Costco charge" when no date is given. */
const RECENT_DAYS = 180;
/** "Dec 2" also finds a charge posted a few days either side. */
const NEAR_DAYS = 3;

const STOP_WORDS = new Set(['the', 'a', 'an', 'my', 'charge', 'charges', 'payment', 'purchase', 'transaction', 'transactions', 'expense', 'income', 'deposit', 'all', 'every', 'at', 'from']);

/**
 * The transactions a description fits, best first. Words are matched loosely against the store
 * and description; amounts exactly; a date finds a few days either side.
 *
 * `exact` are the rows that fit exactly: the same name (when one is given; `sameName`) on the very
 * date (when one is given). They come first in `rows`, then the rest by how close the name is, so
 * the row the person named is never pushed off a card by loose matches (QA 2026-12-18).
 */
export async function findTransactions(
  ctx: Ctx,
  find: Find,
  opts: { manualOnly?: boolean; many?: boolean } = {},
): Promise<{ rows: TransactionRow[]; exact: TransactionRow[]; vague: boolean }> {
  const vague = !find.text && !find.amountCents && !find.dateText && !find.periodText;
  if (vague) return { rows: [], exact: [], vague };
  const day = find.dateText ? parseDate(find.dateText, ctx.today, 'past') : null;
  const period = !day && find.periodText ? parsePeriod(find.periodText, ctx.today) : null;
  const from = day ? addDays(day, -NEAR_DAYS) : period ? period.from : opts.many ? undefined : addDays(ctx.today, -RECENT_DAYS);
  const to = day ? addDays(day, NEAR_DAYS) : period?.to;
  const words = find.text ? normalize(find.text).split(' ').filter((w) => w.length > 1 && !STOP_WORDS.has(w)) : [];
  const text = words.length ? find.text : undefined;
  // The longest word narrows the search in the database; the rest is matched below.
  const q = [...words].sort((a, b) => b.length - a.length)[0];
  let rows = await listTransactions(ctx.db, { q, from, to, limit: 5000 });
  const score = (r: TransactionRow) => (text ? Math.max(nameScore(text, r.merchant ?? r.name), nameScore(text, r.name)) : 1);
  if (text) rows = rows.filter((r) => score(r) >= 0.5);
  if (find.amountCents) rows = rows.filter((r) => Math.abs(r.amountCents) === find.amountCents);
  if (find.kind) rows = rows.filter((r) => (find.kind === 'income') === r.amountCents > 0);
  if (find.account) rows = rows.filter((r) => nameScore(find.account!, r.accountName) >= 0.5 || nameScore(find.account!, `${r.accountName} ${r.accountMask ?? ''}`) >= 0.5);
  if (opts.manualOnly) rows = rows.filter((r) => r.source === 'manual');
  const isExact = (r: TransactionRow) => (!text || sameName(text, r.merchant ?? r.name) || sameName(text, r.name)) && (!day || r.date === day);
  const gap = (r: TransactionRow) => (day ? Math.abs(Date.parse(r.date) - Date.parse(day)) : 0);
  const ranked = rows
    .map((r) => ({ r, exact: isExact(r), score: score(r) }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || gap(a.r) - gap(b.r) || b.r.date.localeCompare(a.r.date));
  const sorted = ranked.slice(0, MAX_TARGETS);
  return { rows: sorted.map((x) => x.r), exact: sorted.filter((x) => x.exact).map((x) => x.r), vague };
}

export const transactionOption = (r: TransactionRow) => ({
  key: String(r.id),
  label: r.merchant ?? r.name,
  detail: `${shortDate(r.date)} · ${r.accountName}${r.source === 'manual' ? ' · added by hand' : ''}`,
  amountCents: r.amountCents,
});

/** "the Costco charge on Dec 2" in words, for "I couldn't find …". */
export function describeFind(find: Find): string {
  const parts = [find.text, find.amountCents ? money(find.amountCents) : undefined, find.dateText && `on ${find.dateText}`, find.periodText && `in ${find.periodText}`, find.account && `in ${find.account}`];
  return parts.filter(Boolean).join(' ') || 'that';
}

/**
 * Picks the rows a card is about. Several possible rows for a one-row change ask the person to pick;
 * a pick must be one of the rows offered.
 */
export function chooseTargets(
  rows: TransactionRow[],
  choices: { targets?: string[]; exclude?: string[] },
  many: boolean,
): { chosen: TransactionRow[]; ask: boolean } {
  const picked = choices.targets;
  if (many) {
    // Every match, less the ones unticked on the card.
    const drop = new Set(choices.exclude ?? []);
    return { chosen: rows.filter((r) => !drop.has(String(r.id))), ask: false };
  }
  if (picked?.length) {
    const one = rows.find((r) => String(r.id) === picked[0]);
    if (one) return { chosen: [one], ask: false };
  }
  return rows.length === 1 ? { chosen: rows, ask: false } : { chosen: [], ask: rows.length > 1 };
}

/**
 * The one row a one-row change is about (QA 2026-12-18). Rows that fit exactly win: one is chosen,
 * several are the only ones offered, and loose matches are never mixed in with them. With none
 * exact, the loose ones are `loose`: offered to pick from, labelled, and never chosen on their own
 * when `strict`. A pick must be one of the rows offered.
 */
export function chooseOne(
  found: { rows: TransactionRow[]; exact: TransactionRow[] },
  choices: { targets?: string[] },
  strict: boolean,
): { offered: TransactionRow[]; chosen?: TransactionRow; loose: boolean } {
  const loose = found.exact.length === 0;
  const offered = loose ? found.rows : found.exact;
  const picked = choices.targets?.[0];
  const chosen = picked !== undefined ? offered.find((r) => String(r.id) === picked) : offered.length === 1 && !(loose && strict) ? offered[0] : undefined;
  return { offered, chosen, loose };
}

/** Said with loose matches, so they never pass for the one named. */
export const NOT_EXACT = 'Not an exact match';

/** Up to this many rows are listed on a card; the rest are counted. */
export const LISTED = 12;

export function targetsBlock(rows: TransactionRow[], chosen: TransactionRow[], multiple: boolean, loose = false) {
  const listed = rows.slice(0, multiple ? LISTED : 8);
  return {
    options: listed.map(transactionOption).map((o) => (loose ? { ...o, detail: `${NOT_EXACT} · ${o.detail}` } : o)),
    selected: chosen.map((r) => String(r.id)).filter((k) => listed.some((r) => String(r.id) === k)),
    multiple,
    ...(multiple && rows.length > listed.length && { hidden: rows.length - listed.length }),
  };
}

export const notFound = (what: string, href = '/transactions'): { reply: Reply } => ({
  reply: { text: `I couldn't find ${what}.`, href, linkLabel: 'Open the list' },
});

export const areaLabel = (area: keyof typeof AREA_LABELS) => AREA_LABELS[area];

type TargetOption = { key: string; label: string; detail: string; amountCents?: number };

/**
 * One of several things a request could mean (a mortgage, an account, a holding): the one picked on
 * the card, or the only match. With several and none picked, `targets` lists them to tap.
 */
/** How many choices a card lists to pick from: enough for every account a household has. */
export const MAX_CHOICES = 25;

export function pickOne<T>(
  matches: T[],
  choices: Choices,
  key: (item: T) => string,
  option: (item: T) => Omit<TargetOption, 'key'>,
): { picked?: T; targets?: Proposal['targets'] } {
  const options = matches.slice(0, MAX_CHOICES).map((m) => ({ key: key(m), ...option(m) }));
  const chosen = choices.targets?.[0];
  const picked = chosen !== undefined ? matches.find((m) => key(m) === chosen) : matches.length === 1 ? matches[0] : undefined;
  return {
    picked,
    targets: matches.length > 1 ? { options, selected: picked ? [key(picked)] : [], multiple: false } : undefined,
  };
}

/** Before → after, only when it changes. */
export function changeLine(label: string, before: string, after: string): Line[] {
  return before === after ? [] : [{ label, before, value: after }];
}
