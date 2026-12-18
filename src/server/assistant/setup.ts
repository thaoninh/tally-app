import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { accounts, categories, transactions, watchlist, type ManualAccountType } from '@/db/schema';
import { AREA_LABELS } from '@/lib/format';
import type { CategoryArea, Draft } from '@/lib/assistant/draft';
import { bestMatches } from '@/lib/assistant/match';
import { openPage } from '@/lib/agent/pages';
import { normalizeSymbol } from '@/lib/quotes';
import { createBugReport, deleteBugReport } from '../bugs';
import { listAccounts } from '../data';
import { createCategory, createProperty, updateAccount, updateCategory } from '../mutations';
import { addToWatchlist, listWatchlist, removeFromWatchlist } from '../quotes';
import { addManualAccount } from '../statement-import';
import { categoriesOf, changeLine, pickOne } from './shared';
import { notReady, type Ctx, type Proposal, type Tool } from './types';

/**
 * Ask Tally, version 2: categories, properties, accounts, the watchlist and bug reports. Only
 * additions and renames: deleting stays on each page, where it can't be undone by accident.
 */

const card = (title: string, confirmLabel: string): Proposal => ({ title, lines: [], warnings: [], confirmLabel, danger: false, ready: true });
const KIND_LABELS = { income: 'Income', expense: 'Spending', transfer: 'Transfer' } as const;

/** Transactions filed under these categories (a property's types included). */
async function filedUnder(ctx: Ctx, ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const [row] = await ctx.db.select({ n: count() }).from(transactions).where(inArray(transactions.categoryId, ids));
  return row?.n ?? 0;
}

/** Undo for a category or property added here: only while nothing is filed under it. */
async function removeAdded(ctx: Ctx, id: number, name: string) {
  const children = await ctx.db.select({ id: categories.id }).from(categories).where(eq(categories.parentId, id));
  if (await filedUnder(ctx, [id, ...children.map((c) => c.id)])) {
    throw new Error(`Transactions are filed under ${name} now. Delete it in Settings → Categories if you’re sure.`);
  }
  await ctx.db.delete(categories).where(eq(categories.id, id));
}

/* ---------- A new category ---------- */

type AddCategoryDraft = Extract<Draft, { tool: 'addCategory' }>;
type AddCategoryArgs = { name: string; kind: 'income' | 'expense' | 'transfer'; area: CategoryArea; emoji?: string; parentId: number | null; parentName: string | null };

export const addCategory: Tool<AddCategoryDraft, AddCategoryArgs> = {
  async resolve(ctx, d, ch) {
    const all = await categoriesOf(ctx);
    let parent: (typeof all)[number] | undefined;
    let targets: Proposal['targets'];
    if (d.property) {
      const groups = bestMatches(d.property, all.filter((c) => c.kind === 'group'), (c) => c.name);
      if (!groups.length) return { reply: { text: `There is no property called “${d.property}”. Add it first, like “add a property called ${d.property}”.` } };
      ({ picked: parent, targets } = pickOne(groups, ch, (c) => String(c.id), (c) => ({ label: c.name, detail: 'Property' })));
      if (!parent) return { proposal: { ...card('Add a category', 'Add category'), targets, ...notReady('Pick which property') } };
    }
    const kind = d.kind ?? 'expense';
    if (parent && kind === 'transfer') return { reply: { text: 'A property’s types are income or costs, not transfers.' } };
    const area: CategoryArea = parent ? parent.area : kind === 'transfer' ? 'personal' : (d.area ?? 'personal');
    const taken = all.find((c) => c.name.toLowerCase() === d.name.toLowerCase() && c.parentId === (parent?.id ?? null));
    if (taken) return { reply: { text: `There is already a category called ${taken.name}${parent ? ` under ${parent.name}` : ''}.` } };
    return {
      proposal: {
        ...card('Add a category', 'Add category'),
        targets,
        lines: [
          { label: 'Name', value: `${d.emoji ? `${d.emoji} ` : ''}${d.name}` },
          { label: 'Kind', value: KIND_LABELS[kind] },
          { label: parent ? 'Under' : 'Section', value: parent ? parent.name : AREA_LABELS[area] },
        ],
      },
      args: { name: d.name, kind, area, emoji: d.emoji, parentId: parent?.id ?? null, parentName: parent?.name ?? null },
    };
  },
  async apply(ctx, a) {
    await createCategory(ctx.db, { name: a.name, kind: a.kind, area: a.area, emoji: a.emoji, parentId: a.parentId });
    const [row] = await ctx.db
      .select({ id: categories.id })
      .from(categories)
      .where(and(sql`lower(${categories.name}) = ${a.name.toLowerCase()}`, a.parentId === null ? isNull(categories.parentId) : eq(categories.parentId, a.parentId)));
    return { result: `Added the ${a.name} category${a.parentName ? ` under ${a.parentName}` : ''}.`, undo: row ? { id: row.id, name: a.name } : null };
  },
  async undo(ctx, data: { id: number; name: string }) {
    await removeAdded(ctx, data.id, data.name);
    return `Removed ${data.name}.`;
  },
};

/* ---------- A new property ---------- */

type AddPropertyDraft = Extract<Draft, { tool: 'addProperty' }>;

export const addProperty: Tool<AddPropertyDraft, { name: string }> = {
  async resolve(ctx, d) {
    const taken = (await categoriesOf(ctx)).find((c) => c.parentId === null && c.name.toLowerCase() === d.name.toLowerCase());
    if (taken) return { reply: { text: `There is already a category called ${taken.name}.` } };
    return {
      proposal: {
        ...card('Add a property', 'Add property'),
        lines: [
          { label: 'Property', value: d.name },
          { label: 'Section', value: AREA_LABELS.rental },
        ],
        warnings: ['It gets the usual types (rent, mortgage, repairs, property tax and so on).'],
      },
      args: { name: d.name },
    };
  },
  async apply(ctx, a) {
    const id = await createProperty(ctx.db, a.name);
    return { result: `Added the property ${a.name}.`, undo: { id, name: a.name } };
  },
  async undo(ctx, data: { id: number; name: string }) {
    await removeAdded(ctx, data.id, data.name);
    return `Removed ${data.name}.`;
  },
};

/* ---------- Rename a category or property ---------- */

type RenameDraft = Extract<Draft, { tool: 'renameCategory' }>;
type RenameArgs = { id: number; before: { name: string; emoji: string }; name: string; emoji: string };

export const renameCategory: Tool<RenameDraft, RenameArgs> = {
  async resolve(ctx, d, ch) {
    const all = await categoriesOf(ctx);
    const byId = new Map(all.map((c) => [c.id, c]));
    const label = (c: (typeof all)[number]) => (c.parentId ? `${byId.get(c.parentId)?.name ?? ''} · ${c.name}` : c.name);
    const matches = bestMatches(d.category, all, (c) => [c.name, label(c)]);
    if (!matches.length) return { reply: { text: `I couldn't find a category called “${d.category}”. Settings → Categories lists them.`, ...openPage('settings') } };
    const { picked, targets } = pickOne(matches, ch, (c) => String(c.id), (c) => ({ label: `${c.emoji} ${label(c)}`, detail: c.kind === 'group' ? 'Property' : KIND_LABELS[c.kind] }));
    const base = { ...card('Rename a category', 'Save'), targets };
    if (!picked) return { proposal: { ...base, ...notReady('Pick which category') } };
    const name = d.name ?? picked.name;
    const emoji = d.emoji ?? picked.emoji;
    const lines = [...changeLine('Name', picked.name, name), ...changeLine('Emoji', picked.emoji, emoji)];
    if (!lines.length) return { reply: { text: `Say the new name or emoji for ${picked.name}.` } };
    const clash = all.find((c) => c.id !== picked.id && c.parentId === picked.parentId && c.name.toLowerCase() === name.toLowerCase());
    return {
      proposal: { ...base, title: picked.kind === 'group' ? 'Rename a property' : 'Rename a category', lines, warnings: clash ? [`There is already a ${clash.name} here; both would show the same name.`] : [] },
      args: { id: picked.id, before: { name: picked.name, emoji: picked.emoji }, name, emoji },
    };
  },
  async apply(ctx, a) {
    await updateCategory(ctx.db, a.id, { name: a.name, emoji: a.emoji });
    return { result: a.name === a.before.name ? `Changed the emoji for ${a.name}.` : `Renamed ${a.before.name} to ${a.name}.`, undo: { id: a.id, before: a.before } };
  },
  async undo(ctx, data: { id: number; before: { name: string; emoji: string } }) {
    await updateCategory(ctx.db, data.id, data.before);
    return `Put back ${data.before.name}.`;
  },
};

/* ---------- An account's nickname, or hide it ---------- */

type EditAccountDraft = Extract<Draft, { tool: 'editAccount' }>;
type EditAccountArgs = { id: number; label: string; patch: { nickname?: string; hidden?: boolean } };

export const editAccount: Tool<EditAccountDraft, EditAccountArgs> = {
  async resolve(ctx, d, ch) {
    const all = await listAccounts(ctx.db);
    // "the Chase card" finds a Chase credit card, "Capital One savings" a savings account.
    const typeWord = (t: string) => ({ credit_card: 'card credit', checking: 'checking', savings: 'savings', loan: 'loan', mortgage: 'mortgage' })[t] ?? '';
    const matches = bestMatches(d.account, all, (a) => [a.name, a.originalName, `${a.institutionName ?? ''} ${a.name} ${typeWord(a.type)}`, `${a.name} ${a.mask ?? ''}`, a.mask ?? '']);
    if (!matches.length) return { reply: { text: `I couldn't find an account called “${d.account}”.`, href: '/accounts', linkLabel: 'Open Accounts' } };
    const { picked, targets } = pickOne(matches, ch, (a) => String(a.id), (a) => ({ label: a.name, detail: `${a.institutionName ?? ''}${a.mask ? ` ••${a.mask}` : ''}${a.hidden ? ' · hidden' : ''}`.trim(), amountCents: a.balanceCents }));
    const base = { ...card('Change an account', 'Save account'), targets };
    if (!picked) return { proposal: { ...base, ...notReady('Pick which account') } };
    const patch: EditAccountArgs['patch'] = {};
    if (d.nickname !== undefined && d.nickname !== picked.name) patch.nickname = d.nickname;
    if (d.hidden !== undefined && d.hidden !== picked.hidden) patch.hidden = d.hidden;
    const lines = [
      ...(patch.nickname !== undefined ? [{ label: 'Name in Tally', before: picked.name, value: patch.nickname }] : []),
      ...(patch.hidden !== undefined ? [{ label: 'Shown', before: picked.hidden ? 'Hidden' : 'Shown', value: patch.hidden ? 'Hidden' : 'Shown' }] : []),
    ];
    if (!lines.length) return { reply: { text: `Nothing to change on ${picked.name}. I can give it a nickname, or hide or show it.` } };
    return {
      proposal: {
        ...base,
        lines: [{ label: 'Account', value: `${picked.originalName}${picked.mask ? ` ••${picked.mask}` : ''}` }, ...lines],
        warnings: patch.hidden ? ['A hidden account leaves net worth and the account lists. Its transactions stay.'] : [],
      },
      args: { id: picked.id, label: picked.name, patch },
    };
  },
  async apply(ctx, a) {
    const [before] = await ctx.db.select({ nickname: accounts.nickname, hidden: accounts.hidden }).from(accounts).where(eq(accounts.id, a.id));
    if (!before) throw new Error('That account is gone. Ask again.');
    await updateAccount(ctx.db, a.id, a.patch);
    const undo = { id: a.id, before: { ...(a.patch.nickname !== undefined && { nickname: before.nickname }), ...(a.patch.hidden !== undefined && { hidden: before.hidden }) } };
    const result = a.patch.nickname !== undefined ? `${a.label} is now called ${a.patch.nickname}.` : a.patch.hidden ? `Hid ${a.label}.` : `${a.label} shows again.`;
    return { result, undo };
  },
  async undo(ctx, data: { id: number; before: { nickname?: string | null; hidden?: boolean } }) {
    await updateAccount(ctx.db, data.id, data.before);
    return 'Put the account back as it was.';
  },
};

/* ---------- A card or account Plaid can't connect ---------- */

type AddAccountDraft = Extract<Draft, { tool: 'addAccount' }>;
type AddAccountArgs = { name: string; institutionName: string | null; mask: string | null; type: ManualAccountType };

const TYPE_LABELS: Record<ManualAccountType, string> = { credit_card: 'Credit card', checking: 'Checking', savings: 'Savings', loan: 'Loan', other: 'Other' };

export const addAccount: Tool<AddAccountDraft, AddAccountArgs> = {
  async resolve(_ctx, d) {
    const type: ManualAccountType = d.accountType ?? (/card|visa|mastercard|amex/i.test(d.name) ? 'credit_card' : 'other');
    return {
      proposal: {
        ...card('Add an account', 'Add account'),
        lines: [
          { label: 'Name', value: d.name },
          ...(d.institution ? [{ label: 'Bank', value: d.institution }] : []),
          ...(d.mask ? [{ label: 'Ends in', value: d.mask }] : []),
          { label: 'Type', value: TYPE_LABELS[type] },
        ],
        warnings: ['Entered by hand: it never syncs. Add its charges by hand or import statements.'],
      },
      args: { name: d.name, institutionName: d.institution ?? null, mask: d.mask ?? null, type },
    };
  },
  async apply(ctx, a) {
    const id = await addManualAccount(ctx.db, a);
    return { result: `Added ${a.name}.`, undo: { id, name: a.name } };
  },
  async undo(ctx, data: { id: number; name: string }) {
    const [used] = await ctx.db.select({ n: count() }).from(transactions).where(eq(transactions.accountId, data.id));
    if (used?.n) throw new Error(`${data.name} has transactions now. Remove it on Accounts if you’re sure.`);
    await ctx.db.delete(accounts).where(and(eq(accounts.id, data.id), isNull(accounts.plaidAccountId)));
    return `Removed ${data.name}.`;
  },
};

/* ---------- Watchlist ---------- */

type WatchDraft = Extract<Draft, { tool: 'watchSymbol' | 'unwatchSymbol' }>;

export const watchSymbol: Tool<WatchDraft, { symbol: string }> = {
  async resolve(ctx, d) {
    const symbol = normalizeSymbol(d.symbol);
    if (!symbol) return { reply: { text: `“${d.symbol}” doesn’t look like a ticker. Try something like AAPL or VTI.` } };
    if ((await listWatchlist(ctx.db, ctx.userId)).some((w) => w.symbol === symbol)) return { reply: { text: `${symbol} is already on your watchlist.` } };
    return { proposal: { ...card('Watch a ticker', 'Watch'), lines: [{ label: 'Add to watchlist', value: symbol }], warnings: ['Tally checks it has a price when you confirm.'] }, args: { symbol } };
  },
  async apply(ctx, a) {
    const symbol = await addToWatchlist(ctx.db, ctx.userId, a.symbol);
    return { result: `Watching ${symbol}.`, undo: { symbol } };
  },
  async undo(ctx, data: { symbol: string }) {
    await removeFromWatchlist(ctx.db, ctx.userId, data.symbol);
    return `Stopped watching ${data.symbol}.`;
  },
};

export const unwatchSymbol: Tool<WatchDraft, { symbol: string }> = {
  async resolve(ctx, d) {
    const list = await listWatchlist(ctx.db, ctx.userId);
    const symbol = normalizeSymbol(d.symbol);
    const row = list.find((w) => w.symbol === symbol) ?? bestMatches(d.symbol, list, (w) => [w.symbol, w.name ?? ''], 0.8)[0];
    if (!row) return { reply: { text: `${symbol ?? d.symbol} isn’t on your watchlist.` } };
    return { proposal: { ...card('Stop watching', 'Stop watching'), lines: [{ label: 'Remove from watchlist', value: `${row.symbol}${row.name ? ` · ${row.name}` : ''}` }] }, args: { symbol: row.symbol } };
  },
  async apply(ctx, a) {
    const [row] = await ctx.db.select().from(watchlist).where(and(eq(watchlist.userId, ctx.userId), eq(watchlist.symbol, a.symbol)));
    await removeFromWatchlist(ctx.db, ctx.userId, a.symbol);
    return { result: `Stopped watching ${a.symbol}.`, undo: row ? { symbol: row.symbol, name: row.name, createdAt: row.createdAt.toISOString() } : null };
  },
  async undo(ctx, data: { symbol: string; name: string | null; createdAt: string }) {
    // Put back as it was, without asking a price source again.
    await ctx.db.insert(watchlist).values({ userId: ctx.userId, symbol: data.symbol, name: data.name, createdAt: new Date(data.createdAt) }).onConflictDoNothing();
    return `Watching ${data.symbol} again.`;
  },
};

/* ---------- Bug report ---------- */

type BugDraft = Extract<Draft, { tool: 'reportBug' }>;

export const reportBug: Tool<BugDraft, { description: string }> = {
  async resolve(_ctx, d) {
    return {
      proposal: { ...card('Report a bug', 'Send report'), lines: [{ label: 'What went wrong', value: d.description }], warnings: ['To attach a screenshot, use Report a bug instead.'] },
      args: { description: d.description },
    };
  },
  async apply(ctx, a) {
    const id = await createBugReport(ctx.db, ctx.userId, { description: a.description, page: null, images: [] });
    return { result: `Sent bug report #${id}.`, undo: { id } };
  },
  async undo(ctx, data: { id: number }) {
    await deleteBugReport(ctx.db, data.id);
    return 'Took the bug report back.';
  },
};

