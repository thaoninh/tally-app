import { and, eq, gte, lte } from 'drizzle-orm';
import { transactions } from '@/db/schema';
import { addDays, parseDate } from '@/lib/assistant/dates';
import type { Draft, EntryChanges } from '@/lib/assistant/draft';
import { bestMatches } from '@/lib/assistant/match';
import { longDate, money } from '@/lib/format';
import { defaultEntryAccount } from '@/lib/manual-entry';
import { addManualTransaction, deleteManualTransaction, updateManualTransaction, type ManualEntryInput } from '../manual-transactions';
import {
  accountText,
  categoriesOf,
  categoryGroups,
  categoryName,
  chooseTargets,
  describeFind,
  entryAccountsOf,
  findTransactions,
  paycheckId,
  pickEntryAccount,
  resolveCategory,
  signedMoney,
  targetsBlock,
} from './shared';
import { notReady, type Choices, type Ctx, type Line, type Proposal, type Tool } from './types';

/** Same-amount rows within this many days are pointed out before a hand entry is added. */
const DUPLICATE_DAYS = 2;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

async function duplicates(ctx: Ctx, signedCents: number, date: string) {
  const rows = await ctx.db
    .select({ date: transactions.date, name: transactions.name, merchant: transactions.merchant })
    .from(transactions)
    .where(
      and(eq(transactions.amountCents, signedCents), gte(transactions.date, addDays(date, -DUPLICATE_DAYS)), lte(transactions.date, addDays(date, DUPLICATE_DAYS))),
    )
    .limit(3);
  return rows.map((r) => `${r.merchant ?? r.name} on ${longDate(r.date)}`);
}

/* ---------- Add a one-time income or expense ---------- */

type AddDraft = Extract<Draft, { tool: 'addEntry' }>;

export const addEntry: Tool<AddDraft, ManualEntryInput> = {
  async resolve(ctx, d, ch) {
    const warnings: string[] = [];
    const guessedCategory = ch.categoryId === undefined ? await resolveCategory(ctx, d) : null;
    const kind = ch.kind ?? d.kind ?? (await kindOfCategory(ctx, guessedCategory));
    const amountCents = ch.amountCents ?? d.amountCents ?? null;
    let date = ch.date && ISO.test(ch.date) ? ch.date : null;
    if (!date && d.dateText) {
      date = parseDate(d.dateText, ctx.today, 'past');
      if (!date) warnings.push(`I couldn't read the date “${d.dateText}”. Pick it below.`);
    }
    if (!date && !d.dateText) {
      date = ctx.today;
      warnings.push('No date was given, so it’s set to today.');
    }
    const fallbackKind = kind ?? 'expense';
    const account = ch.accountId !== undefined ? { id: ch.accountId } : await pickEntryAccount(ctx, d.account, fallbackKind, defaultEntryAccount);
    if (account.refused) warnings.push(`${account.refused} is connected through Plaid, so the bank sends its rows; a hand entry there would count twice. Pick another account.`);
    let categoryId: number | null;
    if (ch.categoryId !== undefined) categoryId = ch.categoryId;
    else if (guessedCategory !== null && (!kind || (await kindOfCategory(ctx, guessedCategory)) === kind)) categoryId = guessedCategory;
    else categoryId = kind === 'income' ? await paycheckId(ctx) : null;
    const description = (ch.description ?? d.description ?? (categoryId !== null ? (await categoryName(ctx, categoryId)).split(' · ').pop() : undefined) ?? (kind === 'income' ? 'Income' : 'Expense')).trim();
    if (amountCents && date && kind) {
      const same = await duplicates(ctx, kind === 'income' ? amountCents : -amountCents, date);
      if (same.length) warnings.push(`Already in Tally with the same amount: ${same.join('; ')}. Make sure this isn't a second copy.`);
    }
    if (date && date > ctx.today) warnings.push('That date is still ahead.');
    const accounts = await entryAccountsOf(ctx);
    const proposal: Proposal = {
      title: kind === 'income' ? 'Add one-time income' : kind === 'expense' ? 'Add one-time expense' : 'Add income or expense',
      lines: [],
      form: {
        kind: kind ?? null,
        kindEditable: true,
        amountCents,
        date,
        description,
        descriptionLabel: 'Description',
        account: { selected: account.id, options: accounts.map((a) => ({ id: a.id, label: accountText(a) })) },
        category: {
          selected: categoryId,
          groups: await categoryGroups(ctx, fallbackKind),
          byKind: { income: await categoryGroups(ctx, 'income'), expense: await categoryGroups(ctx, 'expense') },
        },
      },
      warnings,
      confirmLabel: kind === 'income' ? 'Add income' : kind === 'expense' ? 'Add expense' : 'Add',
      danger: false,
      ready: true,
    };
    const missing = !kind ? 'Pick money in or money out' : !amountCents ? 'Enter the amount' : !date ? 'Pick the date' : account.id === null ? 'Pick the account' : null;
    if (missing) return { proposal: { ...proposal, ...notReady(missing) } };
    return {
      proposal,
      args: { kind: kind!, amountCents: amountCents!, date: date!, description, accountId: account.id!, categoryId, ...(d.notes && { notes: d.notes }) },
    };
  },
  async apply(ctx, args) {
    const id = await addManualTransaction(ctx.db, args, ctx.userId);
    const what = args.kind === 'income' ? 'income' : 'expense';
    return {
      result: `Added ${what} of ${money(args.amountCents)} on ${longDate(args.date)}: ${args.description}.`,
      undo: { transactionId: id },
      ...(args.kind === 'expense' && { followUp: 'receipts' as const }),
    };
  },
  async undo(ctx, data: { transactionId: number }) {
    await deleteManualTransaction(ctx.db, data.transactionId);
    return 'Removed the entry.';
  },
};

async function kindOfCategory(ctx: Ctx, id: number | null): Promise<'income' | 'expense' | undefined> {
  if (id === null) return undefined;
  const c = (await categoriesOf(ctx)).find((x) => x.id === id);
  return c?.kind === 'income' || c?.kind === 'expense' ? c.kind : undefined;
}

/* ---------- Edit or delete one added by hand ---------- */

type Snapshot = ManualEntryInput & { notes: string | null };

const entryOf = (r: { amountCents: number; date: string; merchant: string | null; name: string; accountId: number; categoryId: number | null; notes: string | null }): Snapshot => ({
  kind: r.amountCents > 0 ? 'income' : 'expense',
  amountCents: Math.abs(r.amountCents),
  date: r.date,
  description: r.merchant ?? r.name,
  accountId: r.accountId,
  categoryId: r.categoryId,
  notes: r.notes,
});

async function findEntry(ctx: Ctx, find: Extract<Draft, { tool: 'editEntry' }>['find'], ch: Choices) {
  const { rows, vague } = await findTransactions(ctx, find, { manualOnly: true });
  const { chosen, ask } = chooseTargets(rows, ch, false);
  return { rows, vague, chosen: chosen[0], ask };
}

const notFoundEntry = (find: Extract<Draft, { tool: 'editEntry' }>['find'], vague: boolean) => ({
  reply: {
    text: vague
      ? 'Say which entry, for example “the $400 income on Nov 20”.'
      : `I couldn't find an entry you added by hand that matches ${describeFind(find)}. Only income and expenses added by hand can be edited or deleted.`,
    href: '/transactions',
    linkLabel: 'Open Transactions',
  },
});

type EditDraft = Extract<Draft, { tool: 'editEntry' }>;
type EditArgs = { id: number; before: Snapshot; after: Snapshot };

export const editEntry: Tool<EditDraft, EditArgs> = {
  async resolve(ctx, d, ch) {
    const { rows, vague, chosen, ask } = await findEntry(ctx, d.find, ch);
    if (!rows.length) return notFoundEntry(d.find, vague);
    const base: Proposal = { title: 'Edit an entry you added', lines: [], warnings: [], confirmLabel: 'Save change', danger: false, ready: true };
    if (ask || !chosen) return { proposal: { ...base, targets: targetsBlock(rows, [], false), ...notReady('Pick which entry') } };
    const before = entryOf(chosen);
    const { after, lines, warnings } = await applyChanges(ctx, before, d.changes);
    if (!lines.length) return { reply: { text: 'What should change? For example “change it to $450” or “move it to Cash”.' } };
    const proposal: Proposal = {
      ...base,
      lines: [{ label: 'Entry', value: `${before.description} · ${longDate(before.date)} · ${signedMoney(before.kind === 'income' ? before.amountCents : -before.amountCents)}` }, ...lines],
      targets: rows.length > 1 ? targetsBlock(rows, [chosen], false) : undefined,
      warnings,
    };
    return { proposal, args: { id: chosen.id, before, after } };
  },
  async apply(ctx, args) {
    await updateManualTransaction(ctx.db, args.id, args.after);
    return { result: `Saved: ${args.after.description}, ${money(args.after.amountCents)} on ${longDate(args.after.date)}.`, undo: { id: args.id, before: args.before } };
  },
  async undo(ctx, data: { id: number; before: Snapshot }) {
    await updateManualTransaction(ctx.db, data.id, data.before);
    return 'Put the entry back the way it was.';
  },
};

/** The entry with the asked-for changes, and a before → after line for each. */
async function applyChanges(ctx: Ctx, before: Snapshot, c: EntryChanges) {
  const after: Snapshot = { ...before };
  const lines: Line[] = [];
  const warnings: string[] = [];
  if (c.kind && c.kind !== before.kind) {
    after.kind = c.kind;
    lines.push({ label: 'Money', before: before.kind === 'income' ? 'in' : 'out', value: c.kind === 'income' ? 'in' : 'out' });
  }
  if (c.amountCents && c.amountCents !== before.amountCents) {
    after.amountCents = c.amountCents;
    lines.push({ label: 'Amount', before: money(before.amountCents), value: money(c.amountCents) });
  }
  if (c.dateText) {
    const date = parseDate(c.dateText, ctx.today, 'past');
    if (!date) warnings.push(`I couldn't read the date “${c.dateText}”, so the date stays.`);
    else if (date !== before.date) {
      after.date = date;
      lines.push({ label: 'Date', before: longDate(before.date), value: longDate(date) });
    }
  }
  if (c.description && c.description !== before.description) {
    after.description = c.description;
    lines.push({ label: 'Description', before: before.description, value: c.description });
  }
  if (c.account) {
    const options = await entryAccountsOf(ctx);
    const [best] = bestMatches(c.account, options, (a) => [a.name, accountText(a)], 0.6);
    if (!best) warnings.push(`“${c.account}” isn't an account that takes hand entries, so the account stays.`);
    else if (best.id !== before.accountId) {
      after.accountId = best.id;
      lines.push({ label: 'Account', before: options.find((a) => a.id === before.accountId)?.name ?? 'Current', value: best.name });
    }
  }
  if (c.categoryId !== undefined || c.category) {
    const id = await resolveCategory(ctx, c, after.kind);
    if (id === null) warnings.push('That category doesn’t fit, so the category stays.');
    else if (id !== before.categoryId) {
      after.categoryId = id;
      lines.push({ label: 'Category', before: await categoryName(ctx, before.categoryId), value: await categoryName(ctx, id) });
    }
  }
  if (c.notes !== undefined && c.notes !== before.notes) {
    after.notes = c.notes;
    lines.push({ label: 'Notes', before: before.notes ?? '—', value: c.notes });
  }
  return { after, lines, warnings };
}

type DeleteDraft = Extract<Draft, { tool: 'deleteEntry' }>;
type Row = typeof transactions.$inferSelect;

export const deleteEntry: Tool<DeleteDraft, { id: number }> = {
  async resolve(ctx, d, ch) {
    const { rows, vague, chosen, ask } = await findEntry(ctx, d.find, ch);
    if (!rows.length) return notFoundEntry(d.find, vague);
    const base: Proposal = { title: 'Delete an entry you added', lines: [], warnings: [], confirmLabel: 'Delete', danger: true, ready: true };
    if (ask || !chosen) return { proposal: { ...base, targets: targetsBlock(rows, [], false), ...notReady('Pick which entry') } };
    const proposal: Proposal = {
      ...base,
      lines: [
        { label: 'Entry', value: chosen.merchant ?? chosen.name },
        { label: 'Date', value: longDate(chosen.date) },
        { label: 'Amount', value: signedMoney(chosen.amountCents), tone: chosen.amountCents > 0 ? 'pos' : undefined },
        { label: 'Account', value: chosen.accountName },
      ],
      targets: rows.length > 1 ? targetsBlock(rows, [chosen], false) : undefined,
      warnings: chosen.split ? ['It’s split by a receipt; the receipt stays but loses its link.'] : [],
    };
    return { proposal, args: { id: chosen.id } };
  },
  async apply(ctx, args) {
    const [row] = await ctx.db.select().from(transactions).where(eq(transactions.id, args.id));
    await deleteManualTransaction(ctx.db, args.id);
    return { result: `Deleted ${row?.merchant ?? row?.name ?? 'the entry'}.`, undo: row ? { row } : null };
  },
  async undo(ctx, data: { row: Row }) {
    // The same row back, with its id, who added it and when.
    const row = { ...data.row, createdAt: new Date(data.row.createdAt) };
    await ctx.db.insert(transactions).values(row);
    return 'Brought the entry back.';
  },
};
