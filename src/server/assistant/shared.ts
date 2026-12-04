import { and, desc, eq } from 'drizzle-orm';
import { transactions } from '@/db/schema';
import { categoryLabel } from '@/lib/categories';
import { AREA_LABELS, money, shortDate } from '@/lib/format';
import { addDays, parseDate, parsePeriod } from '@/lib/assistant/dates';
import type { Find } from '@/lib/assistant/draft';
import { bestMatches, nameScore, normalize } from '@/lib/assistant/match';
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
  if (byId && fits(byId)) return byId.id;
  if (want.category) {
    const [best] = bestMatches(want.category, all.filter(fits), (c) => [c.label, c.name], 0.6);
    if (best) return best.id;
  }
  return null;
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
 */
export async function findTransactions(
  ctx: Ctx,
  find: Find,
  opts: { manualOnly?: boolean; many?: boolean } = {},
): Promise<{ rows: TransactionRow[]; vague: boolean }> {
  const vague = !find.text && !find.amountCents && !find.dateText && !find.periodText;
  if (vague) return { rows: [], vague };
  const day = find.dateText ? parseDate(find.dateText, ctx.today, 'past') : null;
  const period = !day && find.periodText ? parsePeriod(find.periodText, ctx.today) : null;
  const from = day ? addDays(day, -NEAR_DAYS) : period ? period.from : opts.many ? undefined : addDays(ctx.today, -RECENT_DAYS);
  const to = day ? addDays(day, NEAR_DAYS) : period?.to;
  const words = find.text ? normalize(find.text).split(' ').filter((w) => w.length > 1 && !STOP_WORDS.has(w)) : [];
  // The longest word narrows the search in the database; the rest is matched below.
  const q = [...words].sort((a, b) => b.length - a.length)[0];
  let rows = await listTransactions(ctx.db, { q, from, to, limit: 5000 });
  if (find.text && words.length) rows = rows.filter((r) => Math.max(nameScore(find.text!, r.merchant ?? r.name), nameScore(find.text!, r.name)) >= 0.5);
  if (find.amountCents) rows = rows.filter((r) => Math.abs(r.amountCents) === find.amountCents);
  if (find.kind) rows = rows.filter((r) => (find.kind === 'income') === r.amountCents > 0);
  if (find.account) rows = rows.filter((r) => nameScore(find.account!, r.accountName) >= 0.5 || nameScore(find.account!, `${r.accountName} ${r.accountMask ?? ''}`) >= 0.5);
  if (opts.manualOnly) rows = rows.filter((r) => r.source === 'manual');
  if (day) {
    const gap = (r: TransactionRow) => Math.abs(Date.parse(r.date) - Date.parse(day));
    rows = [...rows].sort((a, b) => gap(a) - gap(b) || b.date.localeCompare(a.date));
  }
  return { rows: rows.slice(0, MAX_TARGETS), vague };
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

/** Up to this many rows are listed on a card; the rest are counted. */
export const LISTED = 12;

export function targetsBlock(rows: TransactionRow[], chosen: TransactionRow[], multiple: boolean) {
  const listed = rows.slice(0, multiple ? LISTED : 8);
  return {
    options: listed.map(transactionOption),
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
