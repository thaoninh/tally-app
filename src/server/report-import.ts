import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { accountLabel, accounts, categories, merchantFlags, rules, transactions, type AccountType } from '@/db/schema';
import {
  newAccountName,
  accountTypeGuess,
  categoryNameFor,
  institutionGuess,
  maskOf,
  matchRows,
  notesFor,
  readReport,
  sameMask,
  unmappedCategories,
  type ReportRow,
} from '@/lib/report-import';
import { manualDeposits } from './income';
import { estimatedMortgagePayments } from './mortgage-payments';
import { matchFlags, matchRule } from './categorize';

/** Where one of the export's accounts goes: an existing Tally account, a new manual one, or nowhere. */
export type Target = number | 'new' | 'skip';

export type ImportOptions = {
  /** Export account → target. Accounts left out get the suggested target. */
  mapping?: Record<string, Target>;
  /**
   * Also add rows Tally doesn't have that fall inside the dates a connected (Plaid) account already
   * covers. Off by default: those are usually the same purchase with a changed amount (a tip).
   */
  includeInRange?: boolean;
};

export type AccountPlan = {
  /** The account as the export names it. */
  account: string;
  mask: string | null;
  rows: number;
  from: string;
  to: string;
  target: Target;
  suggested: Target;
  /** Tally accounts with the same number. */
  candidates: { id: number; name: string }[];
  targetName: string | null;
  connected: boolean;
  /** Loaded from an earlier run. */
  alreadyLoaded: number;
  /** Same amount within two days of a transaction Tally already has. */
  matched: number;
  /** Not in Tally, inside the dates Plaid already covers for this account: not added unless asked. */
  inRange: number;
  /** Plaid's first date for this account. */
  plaidFrom: string | null;
  pending: number;
  add: number;
  addFrom: string | null;
  addTo: string | null;
  examples: { date: string; merchant: string; amountCents: number }[];
};

export type ImportPlan = {
  total: number;
  unreadable: number;
  from: string | null;
  to: string | null;
  accounts: AccountPlan[];
  add: number;
  unmapped: { category: string; count: number }[];
  /** Hand-entered items Tally estimates today that the added rows would now cover. */
  overlaps: { kind: 'income' | 'mortgage'; name: string; count: number; cents: number }[];
};

type Prepared = { plan: ImportPlan; toAdd: Map<string, ReportRow[]>; typeFor: Map<string, AccountType> };

const DAY = 86_400_000;
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

async function prepare(db: Db, text: string, options: ImportOptions): Promise<Prepared> {
  const { rows, unreadable } = readReport(text);
  const tally = await db
    .select({ id: accounts.id, name: accountLabel, mask: accounts.mask, type: accounts.type, plaidItemId: accounts.plaidItemId })
    .from(accounts);
  const loadedIds = new Set(
    (await db.select({ id: transactions.importId }).from(transactions).where(isNotNull(transactions.importId))).map((r) => r.id!),
  );

  const groups = new Map<string, ReportRow[]>();
  for (const r of rows) groups.set(r.account, [...(groups.get(r.account) ?? []), r]);

  const plans: AccountPlan[] = [];
  const toAdd = new Map<string, ReportRow[]>();
  const typeFor = new Map<string, AccountType>();
  for (const [account, list] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const mask = maskOf(account);
    const guessType = accountTypeGuess(account);
    const candidates = tally
      .filter((a) => sameMask(a.mask, mask))
      .sort((a, b) => Number(b.type === guessType) - Number(a.type === guessType));
    // A new manual account only for cards Plaid can't connect (Amex and the like). Anything else
    // without a Tally account of the same number is skipped until you choose, so a connected
    // account whose number Plaid shows differently is never loaded twice.
    const suggested: Target = candidates[0]?.id ?? (mask && institutionGuess(account) ? 'new' : 'skip');
    const chosen = options.mapping?.[account];
    const target: Target =
      chosen === 'new' || chosen === 'skip' || (typeof chosen === 'number' && tally.some((a) => a.id === chosen)) ? chosen : suggested;
    const existing = typeof target === 'number' ? tally.find((a) => a.id === target)! : null;
    typeFor.set(account, existing?.type ?? guessType);

    const fresh = list.filter((r) => !loadedIds.has(r.importId));
    const pending = fresh.filter((r) => r.pending).length;
    const candidatesRows = fresh.filter((r) => !r.pending);
    let add: ReportRow[] = [];
    let matched = 0;
    let inRange = 0;
    let plaidFrom: string | null = null;
    if (target === 'new') add = candidatesRows;
    else if (existing) {
      const lo = shift(candidatesRows.reduce((m, r) => (r.date < m ? r.date : m), '9999-12-31'), -3);
      const hi = shift(candidatesRows.reduce((m, r) => (r.date > m ? r.date : m), '0000-01-01'), 3);
      const have = candidatesRows.length
        ? await db
            .select({ id: transactions.id, date: transactions.date, amountCents: transactions.amountCents })
            .from(transactions)
            .where(and(eq(transactions.accountId, existing.id), sql`${transactions.date} between ${lo} and ${hi}`))
        : [];
      const result = matchRows(candidatesRows, have);
      matched = result.matched.length;
      if (existing.plaidItemId !== null) {
        const [first] = await db
          .select({ d: sql<string | null>`min(${transactions.date})` })
          .from(transactions)
          .where(and(eq(transactions.accountId, existing.id), eq(transactions.source, 'plaid')));
        plaidFrom = first?.d ?? null;
      }
      for (const r of result.missing) {
        if (plaidFrom && r.date >= plaidFrom && !options.includeInRange) inRange += 1;
        else add.push(r);
      }
    }
    add.sort((a, b) => a.date.localeCompare(b.date));
    if (add.length) toAdd.set(account, add);
    const dates = list.map((r) => r.date).sort();
    plans.push({
      account,
      mask,
      rows: list.length,
      from: dates[0]!,
      to: dates.at(-1)!,
      target,
      suggested,
      candidates: candidates.map((c) => ({ id: c.id, name: c.name })),
      targetName: existing?.name ?? (target === 'new' ? newAccountName(account) : null),
      connected: existing?.plaidItemId != null,
      alreadyLoaded: list.length - fresh.length,
      matched,
      inRange,
      plaidFrom,
      pending,
      add: add.length,
      addFrom: add[0]?.date ?? null,
      addTo: add.at(-1)?.date ?? null,
      examples: add.slice(-3).map((r) => ({ date: r.date, merchant: r.merchant || r.statement, amountCents: r.amountCents })),
    });
  }

  const added = [...toAdd.values()].flat();
  const dates = rows.map((r) => r.date).sort();
  const plan: ImportPlan = {
    total: rows.length,
    unreadable,
    from: dates[0] ?? null,
    to: dates.at(-1) ?? null,
    accounts: plans,
    add: added.length,
    unmapped: unmappedCategories(added),
    overlaps: dates.length ? await overlaps(db, added, typeFor, dates[0]!, dates.at(-1)!) : [],
  };
  return { plan, toAdd, typeFor };
}

/**
 * Income sources and mortgages you entered by hand are counted in Cash flow when no matching
 * transaction exists. These are the ones the added rows would now match, using the same windows
 * (deposits: 5 days and 1%; mortgage payments: 20 days and 1%), so nothing is counted twice.
 */
async function overlaps(db: Db, added: ReportRow[], typeFor: Map<string, AccountType>, from: string, to: string) {
  const out = new Map<string, { kind: 'income' | 'mortgage'; name: string; count: number; cents: number }>();
  const bump = (kind: 'income' | 'mortgage', name: string, cents: number) => {
    const key = `${kind}:${name}`;
    const o = out.get(key) ?? { kind, name, count: 0, cents: 0 };
    o.count += 1;
    o.cents += cents;
    out.set(key, o);
  };
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(500, Math.round(b * 0.01));
  const used = new Set<ReportRow>();
  const inWindow = (r: ReportRow, date: string, days: number) => r.date >= shift(date, -days) && r.date <= shift(date, days);
  for (const d of await manualDeposits(db, from, to)) {
    const hit = added.find(
      (r) => !used.has(r) && r.amountCents > 0 && categoryNameFor(r, typeFor.get(r.account)!) !== 'Transfer' && inWindow(r, d.date, 5) && near(r.amountCents, d.cents),
    );
    if (hit) {
      used.add(hit);
      bump('income', d.name, d.cents);
    }
  }
  for (const p of await estimatedMortgagePayments(db, from, to)) {
    const hit = added.find((r) => !used.has(r) && r.amountCents < 0 && inWindow(r, p.date, 20) && near(-r.amountCents, p.cents));
    if (hit) {
      used.add(hit);
      bump('mortgage', p.name, p.cents);
    }
  }
  return [...out.values()];
}

/** What loading the export would do, without changing anything. */
export async function planReportImport(db: Db, text: string, options: ImportOptions = {}): Promise<ImportPlan> {
  return (await prepare(db, text, options)).plan;
}

/**
 * Adds what the plan says Tally is missing, marked as coming from a report. New manual accounts
 * (no bank connection) are made for export accounts mapped to "new". Rows already loaded are
 * never added twice (each keeps the export's Id).
 */
export async function applyReportImport(db: Db, text: string, options: ImportOptions = {}) {
  const { plan, toAdd, typeFor } = await prepare(db, text, options);
  const cats = await db.select({ id: categories.id, name: categories.name, parentId: categories.parentId, kind: categories.kind }).from(categories);
  const kindById = new Map(cats.map((c) => [c.id, c.kind]));
  const byName = new Map(cats.filter((c) => c.parentId === null && c.kind !== 'group').map((c) => [c.name.toLowerCase(), c.id]));
  const ruleRows = await db.select().from(rules);
  const flagRules = await db.select().from(merchantFlags);
  let inserted = 0;
  const created: { id: number; name: string }[] = [];

  await db.transaction(async (tx) => {
    for (const a of plan.accounts) {
      const rows = toAdd.get(a.account);
      if (!rows?.length || a.target === 'skip') continue;
      let accountId: number;
      if (a.target === 'new') {
        // A manual account: no bank connection. A later run finds it again by its number.
        const [row] = await tx
          .insert(accounts)
          .values({
            name: newAccountName(a.account),
            mask: a.mask,
            type: typeFor.get(a.account)!,
            institutionName: institutionGuess(a.account),
            balanceCents: 0,
          })
          .returning({ id: accounts.id });
        accountId = row!.id;
        created.push({ id: accountId, name: newAccountName(a.account) });
      } else accountId = a.target;
      const type = typeFor.get(a.account)!;
      const values = rows.map((r) => {
        const text = `${r.merchant} ${r.statement}`;
        const rule = matchRule(ruleRows, text, accountId);
        const mapped = categoryNameFor(r, type);
        const exportCategory = mapped ? (byName.get(mapped.toLowerCase()) ?? null) : null;
        // Your rules win, except a transfer rule (e.g. "American Express" → Credit card payment) never
        // swallows money the export calls income, such as a paycheck deposited at that bank.
        const ruleHidesIncome =
          rule !== null && r.amountCents > 0 && kindById.get(rule.categoryId) === 'transfer' && exportCategory !== null && kindById.get(exportCategory) === 'income';
        const categoryId = (ruleHidesIncome ? null : rule?.categoryId) ?? exportCategory;
        return {
          accountId,
          date: r.date,
          amountCents: r.amountCents,
          name: r.statement || r.merchant,
          merchant: r.merchant || null,
          plaidCategory: r.category || null,
          categoryId,
          categorizedBy: rule && !ruleHidesIncome ? ('rule' as const) : categoryId !== null ? ('auto' as const) : null,
          notes: notesFor(r),
          source: 'report' as const,
          importId: r.importId,
          ...matchFlags(flagRules, text),
        };
      });
      for (let i = 0; i < values.length; i += 400) {
        const done = await tx
          .insert(transactions)
          .values(values.slice(i, i + 400))
          .onConflictDoNothing({ target: transactions.importId })
          .returning({ id: transactions.id });
        inserted += done.length;
      }
    }
  });
  return { plan, inserted, created };
}

/** How many transactions came from a report, per account (for Settings). */
export async function reportCounts(db: Db) {
  return db
    .select({ accountId: transactions.accountId, name: accountLabel, n: sql<number>`count(*)::int`, from: sql<string>`min(${transactions.date})`, to: sql<string>`max(${transactions.date})` })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(eq(transactions.source, 'report'))
    .groupBy(transactions.accountId, accountLabel);
}

/** Removes every transaction a report added. Accounts made for it stay (hide or delete them in Accounts). */
export async function undoReportImport(db: Db) {
  const removed = await db.delete(transactions).where(eq(transactions.source, 'report')).returning({ id: transactions.id });
  return removed.length;
}
