import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { merchantFlags, rules, transactions } from '@/db/schema';
import type { Draft, Find } from '@/lib/assistant/draft';
import { longDate } from '@/lib/format';
import type { TransactionRow } from '../data';
import { createRule, ruleTextFor, setTransactionCategory, setTransactionFlags, setTransactionsCategory, updateTransaction } from '../mutations';
import { categoryGroups, categoryName, chooseTargets, describeFind, findTransactions, resolveCategory, signedMoney, targetsBlock } from './shared';
import { notReady, type Choices, type Ctx, type Line, type Proposal, type Resolved, type Tool } from './types';

/* ---------- Snapshots, so Undo puts rows back exactly ---------- */

type CategorySnap = { id: number; categoryId: number | null; categorizedBy: 'auto' | 'rule' | 'user' | null };
type FlagSnap = { id: number; recurring: boolean; fixedCost: boolean };
type DetailSnap = { id: number; notes: string | null; excluded: boolean; merchant: string | null };

const likeOf = (match: string) => `%${match.replace(/[%_]/g, '')}%`;
const matching = (match: string) => or(ilike(transactions.merchant, likeOf(match)), ilike(transactions.name, likeOf(match)));

async function categorySnap(db: Db, where: ReturnType<typeof and>): Promise<CategorySnap[]> {
  return db.select({ id: transactions.id, categoryId: transactions.categoryId, categorizedBy: transactions.categorizedBy }).from(transactions).where(where);
}

async function restoreCategories(db: Db, snap: CategorySnap[]) {
  for (const r of snap) await db.update(transactions).set({ categoryId: r.categoryId, categorizedBy: r.categorizedBy }).where(eq(transactions.id, r.id));
}

/** The rows a rule for `match` would refile: from that merchant and not filed by hand. */
const ruleReach = (match: string) => and(matching(match), or(isNull(transactions.categorizedBy), ne(transactions.categorizedBy, 'user')));

/* ---------- Which transactions ---------- */

type Picked = { rows: TransactionRow[]; chosen: TransactionRow[]; many: boolean };

async function pickTransactions(ctx: Ctx, find: Find, ch: Choices): Promise<Picked | { reply: { text: string; href?: string; linkLabel?: string } }> {
  const many = Boolean(find.all);
  const found = await findTransactions(ctx, find, { many });
  const { vague } = found;
  // One row: the ones named exactly, when there are any, are the only ones offered (QA 2026-12-18).
  const rows = !many && found.exact.length ? found.exact : found.rows;
  if (vague) return { reply: { text: 'Say which transactions, for example “the Costco charge on Dec 2” or “all Shell charges in November”.' } };
  if (!rows.length) return { reply: { text: `I couldn't find ${describeFind(find)}.`, href: '/transactions', linkLabel: 'Open Transactions' } };
  const { chosen } = chooseTargets(rows, ch, many);
  return { rows, chosen, many };
}

/** The card's header lines for the rows it changes. */
function rowLines(picked: Picked): Line[] {
  const { chosen, many } = picked;
  if (!many && chosen[0]) {
    const r = chosen[0];
    return [{ label: 'Transaction', value: `${r.merchant ?? r.name} · ${longDate(r.date)} · ${signedMoney(r.amountCents)}` }];
  }
  const total = chosen.reduce((sum, r) => sum + r.amountCents, 0);
  return [{ label: 'Transactions', value: `${chosen.length} · ${signedMoney(total)}` }];
}

const countLabel = (n: number) => `${n} transaction${n === 1 ? '' : 's'}`;

/** A one-row change with several possible rows: list them to pick from. */
function pickFirst(picked: Picked, base: Proposal): Resolved<never> | null {
  if (picked.many || picked.chosen.length) return null;
  return { proposal: { ...base, targets: targetsBlock(picked.rows, [], false), ...notReady('Pick which transaction') } };
}

const targetsFor = (picked: Picked) =>
  picked.many || picked.rows.length > 1 ? targetsBlock(picked.rows, picked.chosen, picked.many) : undefined;

/* ---------- File under a category ---------- */

type CategoryDraft = Extract<Draft, { tool: 'setCategory' }>;
type CategoryArgs = { ids: number[]; categoryId: number; remember: boolean };

export const setCategory: Tool<CategoryDraft, CategoryArgs> = {
  async resolve(ctx, d, ch) {
    const picked = await pickTransactions(ctx, d.find, ch);
    if ('reply' in picked) return picked;
    const categoryId = ch.categoryId !== undefined ? ch.categoryId : await resolveCategory(ctx, d);
    const remember = Boolean(d.remember) && !picked.many;
    const base: Proposal = {
      title: picked.many ? `File ${countLabel(picked.chosen.length)}` : 'File a transaction',
      lines: [],
      form: { category: { selected: categoryId, groups: await categoryGroups(ctx) } },
      warnings: [],
      confirmLabel: picked.many ? `Apply to ${countLabel(picked.chosen.length)}` : 'Save category',
      danger: false,
      ready: true,
    };
    const first = pickFirst(picked, base);
    if (first) return first;
    const lines = rowLines(picked);
    const current = new Set(picked.chosen.map((r) => r.categoryId));
    lines.push({
      label: 'Category',
      before: current.size === 1 ? await categoryName(ctx, [...current][0] ?? null) : 'Mixed',
      value: categoryId === null ? 'Pick one below' : await categoryName(ctx, categoryId),
    });
    const warnings: string[] = [];
    const split = picked.chosen.filter((r) => r.split).length;
    if (split) warnings.push(`${countLabel(split)} split by a receipt will go back to one category. Undo won’t bring the split back.`);
    const ruleText = remember ? ruleTextFor(picked.chosen[0]!) : null;
    if (ruleText) lines.push({ label: 'Rule', value: `Also files every “${ruleText}” charge you haven’t filed by hand, now and later` });
    const proposal: Proposal = { ...base, lines, targets: targetsFor(picked), warnings };
    if (categoryId === null) return { proposal: { ...proposal, ...notReady('Pick the category') } };
    if (!picked.chosen.length) return { proposal: { ...proposal, ...notReady('Tick at least one transaction') } };
    return { proposal, args: { ids: picked.chosen.map((r) => r.id), categoryId, remember: Boolean(ruleText) } };
  },
  async apply(ctx, args) {
    const name = await categoryName(ctx, args.categoryId);
    if (args.ids.length === 1) {
      const id = args.ids[0]!;
      const [row] = await ctx.db.select().from(transactions).where(eq(transactions.id, id));
      const match = args.remember && row ? ruleTextFor(row) : null;
      const snap = await categorySnap(ctx.db, match ? or(eq(transactions.id, id), ruleReach(match)) : eq(transactions.id, id));
      const [rule] = match
        ? await ctx.db.select({ id: rules.id, categoryId: rules.categoryId }).from(rules).where(and(sql`lower(${rules.match}) = ${match.toLowerCase()}`, isNull(rules.accountId)))
        : [];
      const { alsoUpdated } = await setTransactionCategory(ctx.db, id, args.categoryId, args.remember);
      return {
        result: `Filed under ${name}${alsoUpdated ? `, and ${countLabel(alsoUpdated)} more from the same store` : ''}.`,
        undo: { snap, rule: match ? { match, previous: rule ?? null } : null },
      };
    }
    const snap = await categorySnap(ctx.db, inArray(transactions.id, args.ids));
    const n = await setTransactionsCategory(ctx.db, args.ids, args.categoryId);
    return { result: `Filed ${countLabel(n)} under ${name}.`, undo: { snap, rule: null } };
  },
  async undo(ctx, data: { snap: CategorySnap[]; rule: { match: string; previous: { id: number; categoryId: number } | null } | null }) {
    if (data.rule) {
      const same = and(sql`lower(${rules.match}) = ${data.rule.match.toLowerCase()}`, isNull(rules.accountId));
      if (data.rule.previous) await ctx.db.update(rules).set({ categoryId: data.rule.previous.categoryId }).where(eq(rules.id, data.rule.previous.id));
      else await ctx.db.delete(rules).where(same);
    }
    await restoreCategories(ctx.db, data.snap);
    return `Put back the category on ${countLabel(data.snap.length)}.`;
  },
};

/* ---------- Always file a store under a category ---------- */

type RuleDraft = Extract<Draft, { tool: 'addRule' }>;

export const addRule: Tool<RuleDraft, { match: string; categoryId: number }> = {
  async resolve(ctx, d, ch) {
    const match = d.match.trim();
    if (match.length < 2) return { reply: { text: 'Which store should the rule match? For example “always file Trader Joe’s as Groceries”.' } };
    const categoryId = ch.categoryId !== undefined ? ch.categoryId : await resolveCategory(ctx, d);
    const reach = categoryId === null ? [] : await categorySnap(ctx.db, and(ruleReach(match), or(isNull(transactions.categoryId), ne(transactions.categoryId, categoryId))));
    const proposal: Proposal = {
      title: 'Add a rule',
      lines: [
        { label: 'When the store or description contains', value: `“${match}”` },
        { label: 'File it under', value: categoryId === null ? 'Pick one below' : await categoryName(ctx, categoryId) },
        { label: 'Past transactions refiled now', value: String(reach.length) },
      ],
      form: { category: { selected: categoryId, groups: await categoryGroups(ctx) } },
      warnings: reach.length ? [] : ['No past transactions change; it applies to new ones.'],
      confirmLabel: 'Add rule',
      danger: false,
      ready: true,
    };
    if (categoryId === null) return { proposal: { ...proposal, ...notReady('Pick the category') } };
    return { proposal, args: { match, categoryId } };
  },
  async apply(ctx, args) {
    const snap = await categorySnap(ctx.db, ruleReach(args.match));
    const n = await createRule(ctx.db, args.match, args.categoryId);
    const [rule] = await ctx.db.select({ id: rules.id }).from(rules).where(eq(rules.match, args.match.trim())).orderBy(desc(rules.id)).limit(1);
    return {
      result: `Rule added: “${args.match}” → ${await categoryName(ctx, args.categoryId)}${n ? `; ${countLabel(n)} refiled` : ''}.`,
      undo: { ruleId: rule?.id ?? null, snap },
    };
  },
  async undo(ctx, data: { ruleId: number | null; snap: CategorySnap[] }) {
    if (data.ruleId) await ctx.db.delete(rules).where(eq(rules.id, data.ruleId));
    await restoreCategories(ctx.db, data.snap);
    return 'Removed the rule and put back the categories it changed.';
  },
};

/* ---------- Recurring / fixed cost ---------- */

type FlagsDraft = Extract<Draft, { tool: 'setFlags' }>;
type FlagsArgs = { rows: { id: number; recurring: boolean; fixedCost: boolean }[]; remember: boolean };

const flagText = (f: { recurring: boolean; fixedCost: boolean }) =>
  [f.recurring && 'Recurring', f.fixedCost && 'Fixed cost'].filter(Boolean).join(' · ') || 'Neither';

export const setFlags: Tool<FlagsDraft, FlagsArgs> = {
  async resolve(ctx, d, ch) {
    if (d.recurring === undefined && d.fixedCost === undefined) {
      return { reply: { text: 'Should it be marked recurring, a fixed cost, or neither? For example “mark Netflix as recurring”.' } };
    }
    const picked = await pickTransactions(ctx, d.find, ch);
    if ('reply' in picked) return picked;
    const base: Proposal = { title: 'Mark transactions', lines: [], warnings: [], confirmLabel: 'Save', danger: false, ready: true };
    const first = pickFirst(picked, base);
    if (first) return first;
    const rows = picked.chosen.map((r) => ({ id: r.id, recurring: d.recurring ?? r.recurring, fixedCost: d.fixedCost ?? r.fixedCost }));
    const remember = Boolean(d.remember) && !picked.many;
    const ruleText = remember ? ruleTextFor(picked.chosen[0]!) : null;
    const lines = rowLines(picked);
    if (!picked.many && picked.chosen[0]) lines.push({ label: 'Marks', before: flagText(picked.chosen[0]), value: flagText(rows[0]!) });
    else lines.push({ label: 'Marks', value: [d.recurring !== undefined && (d.recurring ? 'Recurring' : 'Not recurring'), d.fixedCost !== undefined && (d.fixedCost ? 'Fixed cost' : 'Not a fixed cost')].filter(Boolean).join(' · ') });
    if (ruleText) lines.push({ label: 'Also', value: `Every “${ruleText}” transaction, now and later` });
    const proposal: Proposal = {
      ...base,
      title: picked.many ? `Mark ${countLabel(picked.chosen.length)}` : 'Mark a transaction',
      lines,
      targets: targetsFor(picked),
      confirmLabel: picked.many ? `Apply to ${countLabel(picked.chosen.length)}` : 'Save',
    };
    if (!rows.length) return { proposal: { ...proposal, ...notReady('Tick at least one transaction') } };
    return { proposal, args: { rows, remember: Boolean(ruleText) } };
  },
  async apply(ctx, args) {
    const first = args.rows[0]!;
    const [row] = await ctx.db.select().from(transactions).where(eq(transactions.id, first.id));
    const match = args.remember && row ? ruleTextFor(row) : null;
    const ids = args.rows.map((r) => r.id);
    const snap: FlagSnap[] = await ctx.db
      .select({ id: transactions.id, recurring: transactions.recurring, fixedCost: transactions.fixedCost })
      .from(transactions)
      .where(match ? or(inArray(transactions.id, ids), matching(match)) : inArray(transactions.id, ids));
    const [saved] = match ? await ctx.db.select().from(merchantFlags).where(sql`lower(${merchantFlags.match}) = ${match.toLowerCase()}`) : [];
    let also = 0;
    for (const r of args.rows) {
      const { alsoUpdated } = await setTransactionFlags(ctx.db, r.id, { recurring: r.recurring, fixedCost: r.fixedCost }, args.remember);
      also += alsoUpdated;
    }
    return {
      result: `Marked ${countLabel(args.rows.length)}${also ? ` and ${also} more from the same store` : ''}.`,
      undo: { snap, merchant: match ? { match, previous: saved ? { recurring: saved.recurring, fixedCost: saved.fixedCost } : null } : null },
    };
  },
  async undo(ctx, data: { snap: FlagSnap[]; merchant: { match: string; previous: { recurring: boolean; fixedCost: boolean } | null } | null }) {
    if (data.merchant) {
      const same = sql`lower(${merchantFlags.match}) = ${data.merchant.match.toLowerCase()}`;
      await ctx.db.delete(merchantFlags).where(same);
      if (data.merchant.previous) await ctx.db.insert(merchantFlags).values({ match: data.merchant.match, ...data.merchant.previous });
    }
    for (const r of data.snap) await ctx.db.update(transactions).set({ recurring: r.recurring, fixedCost: r.fixedCost }).where(eq(transactions.id, r.id));
    return `Put back the marks on ${countLabel(data.snap.length)}.`;
  },
};

/* ---------- Notes, leave out of totals, store name ---------- */

type DetailDraft = Extract<Draft, { tool: 'updateTransaction' }>;
type DetailArgs = { ids: number[]; patch: { notes?: string; excluded?: boolean; merchant?: string } };

export const updateDetails: Tool<DetailDraft, DetailArgs> = {
  async resolve(ctx, d, ch) {
    const patch = { ...(d.notes !== undefined && { notes: d.notes }), ...(d.excluded !== undefined && { excluded: d.excluded }), ...(d.merchant !== undefined && { merchant: d.merchant }) };
    if (!Object.keys(patch).length) return { reply: { text: 'What should change? A note, the store name, or leaving it out of totals.' } };
    // Only leaving out of totals makes sense for many rows at once.
    const find = patch.notes !== undefined || patch.merchant !== undefined ? { ...d.find, all: false } : d.find;
    const picked = await pickTransactions(ctx, find, ch);
    if ('reply' in picked) return picked;
    const base: Proposal = { title: 'Change a transaction', lines: [], warnings: [], confirmLabel: 'Save', danger: false, ready: true };
    const first = pickFirst(picked, base);
    if (first) return first;
    const one = picked.many ? null : picked.chosen[0];
    const lines = rowLines(picked);
    if (patch.excluded !== undefined) lines.push({ label: 'Counted in totals', before: one ? (one.excluded ? 'No' : 'Yes') : undefined, value: patch.excluded ? 'No (left out)' : 'Yes' });
    if (patch.notes !== undefined) lines.push({ label: 'Notes', before: one?.notes ?? '—', value: patch.notes });
    if (patch.merchant !== undefined) lines.push({ label: 'Store name', before: one ? (one.merchant ?? one.name) : undefined, value: patch.merchant });
    const proposal: Proposal = {
      ...base,
      title: picked.many ? `Change ${countLabel(picked.chosen.length)}` : 'Change a transaction',
      lines,
      targets: targetsFor(picked),
      confirmLabel: picked.many ? `Apply to ${countLabel(picked.chosen.length)}` : 'Save',
    };
    if (!picked.chosen.length) return { proposal: { ...proposal, ...notReady('Tick at least one transaction') } };
    return { proposal, args: { ids: picked.chosen.map((r) => r.id), patch } };
  },
  async apply(ctx, args) {
    const snap: DetailSnap[] = await ctx.db
      .select({ id: transactions.id, notes: transactions.notes, excluded: transactions.excluded, merchant: transactions.merchant })
      .from(transactions)
      .where(inArray(transactions.id, args.ids));
    for (const id of args.ids) await updateTransaction(ctx.db, id, args.patch);
    const what = args.patch.excluded === true ? 'Left out of totals' : args.patch.excluded === false ? 'Counted again' : 'Saved';
    return { result: `${what}: ${countLabel(args.ids.length)}.`, undo: { snap } };
  },
  async undo(ctx, data: { snap: DetailSnap[] }) {
    for (const r of data.snap) await ctx.db.update(transactions).set({ notes: r.notes, excluded: r.excluded, merchant: r.merchant }).where(eq(transactions.id, r.id));
    return 'Put the transaction back the way it was.';
  },
};
