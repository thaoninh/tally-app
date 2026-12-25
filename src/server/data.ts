import type { ReportTxn } from '@/lib/report';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import { applyOverride } from '@/lib/holding-override';
import { housingCategoryIds, isFixedCost } from '@/lib/fixed-costs';
import { countedParts } from '@/lib/receipt';
import { netWorthChangeOf } from '@/lib/net-worth-change';
import { todayIso } from '@/lib/format';
import type { TransactionSort } from '@/lib/transaction-views';
import { manualDeposits } from './income';
import { estimatedMortgagePayments } from './mortgage-payments';
import {
  accountLabel,
  accounts,
  balanceHistory,
  categories,
  holdingOverrides,
  holdings,
  plaidItems,
  rules,
  securities,
  transactions,
  transactionSplits,
  user,
  type Area,
  type CategoryKind,
  type TransactionSource,
} from '@/db/schema';

export async function listCategories(db: Db) {
  return db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.id));
}
export type CategoryRow = Awaited<ReturnType<typeof listCategories>>[number];

export async function listAccounts(db: Db) {
  return db
    .select({
      id: accounts.id,
      name: accountLabel,
      nickname: accounts.nickname,
      originalName: accounts.name,
      officialName: accounts.officialName,
      mask: accounts.mask,
      type: accounts.type,
      subtype: accounts.subtype,
      institutionName: accounts.institutionName,
      balanceCents: accounts.balanceCents,
      availableCents: accounts.availableCents,
      limitCents: accounts.limitCents,
      balanceUpdatedAt: accounts.balanceUpdatedAt,
      costBasisCents: accounts.costBasisCents,
      costShares: accounts.costShares,
      costAvgPrice: accounts.costAvgPrice,
      hidden: accounts.hidden,
      plaidItemId: accounts.plaidItemId,
    })
    .from(accounts)
    .orderBy(asc(accounts.institutionName), asc(accounts.name));
}
export type AccountRow = Awaited<ReturnType<typeof listAccounts>>[number];

export async function listConnections(db: Db) {
  return db
    .select({
      id: plaidItems.id,
      institutionName: plaidItems.institutionName,
      kind: plaidItems.kind,
      status: plaidItems.status,
      error: plaidItems.error,
      lastSyncedAt: plaidItems.lastSyncedAt,
    })
    .from(plaidItems)
    .orderBy(asc(plaidItems.institutionName));
}
export type ConnectionRow = Awaited<ReturnType<typeof listConnections>>[number];

export type TransactionFilters = {
  q?: string;
  accountId?: number;
  categoryId?: number;
  area?: Area;
  kind?: CategoryKind;
  /** Which way the money moved: in (amount > 0) or out (amount < 0). */
  direction?: 'in' | 'out';
  from?: string;
  to?: string;
  review?: boolean;
  /** Only these transactions, for example the ones a notification was about. */
  ids?: number[];
  /** Only transactions marked as repeating. */
  recurring?: boolean;
  /** Only transactions marked as a fixed cost. */
  fixedCost?: boolean;
  /**
   * Exactly the transactions that make up one Cash flow number: the same exclusions (transfers,
   * hidden accounts, transactions left out) and the same rule that uncategorized money counts as
   * personal income or spending by its sign.
   */
  flow?: { area?: Area; kind: 'income' | 'expense'; flag?: 'recurring' | 'fixed' };
  /** With `flow`: the last day counted (default today), as countedTransactions. */
  today?: string;
  /** Newest first unless set. */
  sort?: TransactionSort;
  limit?: number;
  offset?: number;
};

export async function listTransactions(db: Db, f: TransactionFilters = {}): Promise<TransactionRow[]> {
  if (f.flow) return flowTransactions(db, f, f.flow);
  return transactionRows(db, f);
}

type TransactionPart = {
  /** Set when this row is one part of a transaction split by a receipt: the part's id. */
  splitId?: number;
  /** For a part: the whole transaction's amount. */
  partOfCents?: number;
};

/**
 * The transactions behind one Cash flow number (`f.flow`), with a transaction split by a receipt
 * listed once per matching part, so the list adds up to the same number as Cash flow
 * (countedTransactions).
 */
async function flowTransactions(db: Db, f: TransactionFilters, flow: NonNullable<TransactionFilters['flow']>) {
  const { flow: _flow, limit = 100, offset = 0, today = todayIso(), ...rest } = f;
  // Never past today, as countedTransactions: a row dated later is scheduled, not counted yet.
  const all = await transactionRows(db, {
    ...rest,
    to: rest.to && rest.to < today ? rest.to : today,
    ...(flow.flag === 'recurring' && { recurring: true }),
    limit: 100_000,
    offset: 0,
    counted: true,
  });
  const ids = all.filter((r) => r.split).map((r) => r.id);
  const splitRows = ids.length
    ? await db
        .select({
          id: transactionSplits.id,
          transactionId: transactionSplits.transactionId,
          categoryId: transactionSplits.categoryId,
          amountCents: transactionSplits.amountCents,
        })
        .from(transactionSplits)
        .where(inArray(transactionSplits.transactionId, ids))
        .orderBy(asc(transactionSplits.id))
    : [];
  const cats = new Map((await db.select({ id: categories.id, kind: categories.kind, area: categories.area }).from(categories)).map((c) => [c.id, c]));
  const fits = (categoryId: number | null, amountCents: number) => {
    const c = categoryId === null ? undefined : cats.get(categoryId);
    if (c?.kind === 'transfer') return false;
    const kind = c?.kind ?? (amountCents > 0 ? 'income' : 'expense');
    return kind === flow.kind && (!flow.area || (c?.area ?? 'personal') === flow.area);
  };
  // Fixed costs: each part by the shared definition, exactly as countedTransactions counts it.
  const housing = flow.flag === 'fixed' ? await housingCategories(db) : null;
  const out: ((typeof all)[number] & TransactionPart)[] = [];
  for (const row of all) {
    const splits = splitRows.filter((s) => s.transactionId === row.id);
    for (const p of countedParts(row, splits)) {
      if (!fits(p.categoryId, p.amountCents)) continue;
      if (housing && !isFixedCost({ fixedCost: row.fixedCost, categoryId: p.categoryId }, housing)) continue;
      out.push(
        p.splitId === null && splits.length === 0
          ? row
          : { ...row, categoryId: p.categoryId, amountCents: p.amountCents, partOfCents: row.amountCents, ...(p.splitId !== null && { splitId: p.splitId }) },
      );
    }
  }
  return out.slice(offset, offset + limit);
}

async function transactionRows(db: Db, f: TransactionFilters & { counted?: boolean }) {
  const where: (SQL | undefined)[] = [eq(accounts.hidden, false)];
  if (f.q) {
    const like = `%${f.q.replace(/[%_]/g, '')}%`;
    where.push(
      or(
        ilike(transactions.name, like),
        ilike(transactions.merchant, like),
        ilike(transactions.notes, like),
      ),
    );
  }
  if (f.accountId) where.push(eq(transactions.accountId, f.accountId));
  if (f.categoryId) where.push(eq(transactions.categoryId, f.categoryId));
  if (f.area) where.push(eq(categories.area, f.area));
  if (f.kind) {
    where.push(
      eq(transactions.excluded, false),
      sql`(${categories.kind} is null or ${categories.kind} <> 'transfer')`,
      sql`coalesce(${categories.kind}, case when ${transactions.amountCents} > 0 then 'income' else 'expense' end) = ${f.kind}`,
    );
  }
  if (f.direction === 'in') where.push(sql`${transactions.amountCents} > 0`);
  if (f.direction === 'out') where.push(sql`${transactions.amountCents} < 0`);
  if (f.from) where.push(gte(transactions.date, f.from));
  if (f.to) where.push(lte(transactions.date, f.to));
  if (f.review) where.push(isNull(transactions.categoryId));
  if (f.ids) where.push(f.ids.length ? inArray(transactions.id, f.ids) : sql`false`);
  if (f.recurring) where.push(eq(transactions.recurring, true));
  if (f.fixedCost) {
    // The shared definition (src/lib/fixed-costs.ts): marked fixed, or a mortgage/rent category.
    const housing = [...(await housingCategories(db))];
    where.push(housing.length ? or(eq(transactions.fixedCost, true), inArray(transactions.categoryId, housing)) : eq(transactions.fixedCost, true));
  }
  if (f.counted) {
    // What Cash flow counts (countedTransactions); which area and kind each part is in is decided by flowTransactions.
    where.push(eq(transactions.excluded, false), sql`(${categories.kind} is null or ${categories.kind} <> 'transfer')`);
  }
  return db
    .select({
      id: transactions.id,
      date: transactions.date,
      amountCents: transactions.amountCents,
      name: transactions.name,
      merchant: transactions.merchant,
      notes: transactions.notes,
      pending: transactions.pending,
      excluded: transactions.excluded,
      recurring: transactions.recurring,
      fixedCost: transactions.fixedCost,
      source: transactions.source,
      categorizedBy: transactions.categorizedBy,
      categoryId: transactions.categoryId,
      accountId: transactions.accountId,
      accountName: accountLabel,
      accountMask: accounts.mask,
      accountType: accounts.type,
      accountInstitution: accounts.institutionName,
      /** Divided between categories by a receipt (transaction_splits). */
      split: sql<boolean>`exists (select 1 from transaction_splits s where s.transaction_id = ${transactions.id})`,
      /** When it was saved in Tally, and for one added by hand, who added it (bug #22). */
      createdAt: transactions.createdAt,
      addedBy: user.name,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(user, eq(user.id, transactions.createdBy))
    .where(and(...where))
    .orderBy(...transactionOrder(f.sort))
    .limit(f.limit ?? 100)
    .offset(f.offset ?? 0);
}
export type TransactionRow = Awaited<ReturnType<typeof transactionRows>>[number] & TransactionPart;

/** Amount sorts go by size, money in or out alike; ties newest first. */
function transactionOrder(sort: TransactionSort = 'newest'): SQL[] {
  const size = sql`abs(${transactions.amountCents})`;
  if (sort === 'oldest') return [asc(transactions.date), asc(transactions.id)];
  if (sort === 'largest') return [desc(size), desc(transactions.date), desc(transactions.id)];
  if (sort === 'smallest') return [asc(size), desc(transactions.date), desc(transactions.id)];
  return [desc(transactions.date), desc(transactions.id)];
}

export async function reviewCount(db: Db): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(and(isNull(transactions.categoryId), eq(accounts.hidden, false)));
  return row?.n ?? 0;
}

/** Mortgage and rent categories: their costs always count as fixed (src/lib/fixed-costs.ts). */
async function housingCategories(db: Db): Promise<Set<number>> {
  return housingCategoryIds(await db.select({ id: categories.id, name: categories.name, kind: categories.kind, parentId: categories.parentId }).from(categories));
}

export type FlowRow = {
  month: string;
  kind: 'income' | 'expense';
  area: Area;
  categoryId: number | null;
  accountId: number;
  recurring: boolean;
  fixedCost: boolean;
  /** Positive: income received, or money spent (refunds lower it). */
  cents: number;
  /** Set when Tally added this from a mortgage's monthly payment (no matching bank payment): the mortgage's name. */
  fromMortgage?: string;
  /** Set when Tally added this from one of your income sources (no matching deposit found): the source's name. accountId is 0. */
  fromIncome?: string;
};

/**
 * Income and spending by month, area, category and account. Transfers, card payments, hidden
 * accounts and transactions you excluded are left out. Uncategorized money counts as personal,
 * income if it came in and spending if it went out.
 */
export async function flows(db: Db, from: string, to: string, today = todayIso()): Promise<FlowRow[]> {
  // Added up from the same rows Reports lists, so the two can never disagree.
  const groups = new Map<string, FlowRow>();
  for (const r of await countedTransactions(db, from, to, today)) {
    const month = r.date.slice(0, 7);
    const key = [month, r.kind, r.area, r.categoryId, r.accountId, r.recurring, r.fixedCost, r.fromMortgage ?? '', r.fromIncome ?? ''].join('|');
    const g = groups.get(key);
    if (g) g.cents += r.cents;
    else
      groups.set(key, {
        month,
        kind: r.kind,
        area: r.area,
        categoryId: r.categoryId,
        accountId: r.accountId,
        recurring: r.recurring,
        fixedCost: r.fixedCost,
        cents: r.cents,
        ...(r.fromMortgage !== undefined && { fromMortgage: r.fromMortgage }),
        ...(r.fromIncome !== undefined && { fromIncome: r.fromIncome }),
      });
  }
  return [...groups.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * The one place that decides what counts as income and spending: every transaction from `from` to
 * `to`, one row each, never past `today` (QA 2026-12-18: an entry dated Dec 31 is not part of
 * "Actual, Dec 1–17 (so far)"; it shows as scheduled instead, see scheduledTransactions). Transfers,
 * card payments, hidden accounts and transactions you left out are not here; uncategorized money
 * counts by its sign; estimated mortgage payments (Mortgages tab) and deposits you entered (Income
 * tab) are added when no matching bank transaction exists. Cash flow, Home, Reports, Forecast and the
 * AI ideas all add up these same rows, so they always agree.
 */
export async function countedTransactions(db: Db, from: string, to: string, today = todayIso()): Promise<ReportTxn[]> {
  const through = to < today ? to : today;
  const recorded = through < from ? [] : await recordedTransactions(db, from, through);
  const mortgages: ReportTxn[] = (await estimatedMortgagePayments(db, from, to, today)).map((p) => ({
    id: null,
    date: p.date,
    kind: 'expense',
    area: p.area,
    categoryId: p.categoryId,
    accountId: p.accountId,
    merchant: `${p.name} (estimated)`,
    description: 'Mortgage payment Tally estimates from the Mortgages tab',
    recurring: true,
    fixedCost: true,
    source: 'estimate',
    cents: p.cents,
    fromMortgage: p.name,
  }));
  const deposits: ReportTxn[] = (await manualDeposits(db, from, to, today)).map((d) => ({
    id: null,
    date: d.date,
    kind: 'income',
    area: d.area,
    categoryId: d.categoryId,
    accountId: 0,
    merchant: `${d.name} (estimated)`,
    description: 'Deposit you entered on the Income tab',
    recurring: true,
    fixedCost: false,
    source: 'estimate',
    cents: d.cents,
    fromIncome: d.name,
  }));
  return [...recorded, ...mortgages, ...deposits];
}

/**
 * Transactions in `from`–`to` dated after `today` (usually ones added by hand ahead of time): not
 * counted yet anywhere, shown as "Scheduled, Dec 31" under a period's actual numbers. Counted the
 * same way as countedTransactions once their date comes.
 */
export async function scheduledTransactions(db: Db, from: string, to: string, today = todayIso()): Promise<ReportTxn[]> {
  const after = isoDayAfter(today);
  const start = from > after ? from : after;
  return start > to ? [] : recordedTransactions(db, start, to);
}

const isoDayAfter = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Every recorded transaction from `from` to `to` that counts (countedTransactions without the estimates or the cut at today). */
async function recordedTransactions(db: Db, from: string, to: string): Promise<ReportTxn[]> {
  type Raw = {
    id: number;
    date: string;
    kind: 'income' | 'expense';
    area: Area;
    category_id: number | null;
    account_id: number;
    merchant: string | null;
    name: string;
    recurring: boolean;
    fixed_cost: boolean;
    source: TransactionSource;
    amount_cents: string | number;
  };
  const result = (await db.execute(sql`
    select t.id, to_char(t.date, 'YYYY-MM-DD') as date,
      coalesce(c.kind, case when t.amount_cents > 0 then 'income' else 'expense' end) as kind,
      coalesce(c.area, 'personal') as area,
      t.category_id, t.account_id, t.merchant, t.name, t.recurring, t.fixed_cost, t.source, t.amount_cents
    from transactions t
    join accounts a on a.id = t.account_id
    left join categories c on c.id = t.category_id
    where a.hidden = false and t.excluded = false
      and (c.kind is null or c.kind <> 'transfer')
      and t.date between ${from} and ${to}
    order by t.date, t.id`)) as unknown as { rows: Raw[] };
  // A transaction split by a receipt counts as its parts, each under its own category.
  const splitRows = (await db.execute(sql`
    select s.id, s.transaction_id, s.category_id, s.amount_cents, c.kind, c.area
    from transaction_splits s
    join transactions t on t.id = s.transaction_id
    left join categories c on c.id = s.category_id
    where t.date between ${from} and ${to}
    order by s.id`)) as unknown as {
    rows: { id: number; transaction_id: number; category_id: number | null; amount_cents: string | number; kind: CategoryKind | null; area: Area | null }[];
  };
  const housing = await housingCategories(db);
  const splitsByTxn = new Map<number, typeof splitRows.rows>();
  for (const s of splitRows.rows) splitsByTxn.set(s.transaction_id, [...(splitsByTxn.get(s.transaction_id) ?? []), s]);
  return result.rows.flatMap((r) => {
    const amount = Number(r.amount_cents);
    const base = {
      id: r.id,
      date: r.date,
      accountId: r.account_id,
      merchant: r.merchant ?? r.name,
      description: r.name,
      recurring: r.recurring,
      fixedCost: r.fixed_cost,
      source: r.source,
    };
    const splits = splitsByTxn.get(r.id);
    if (!splits)
      return [
        {
          ...base,
          kind: r.kind,
          area: r.area,
          categoryId: r.category_id,
          fixedCost: isFixedCost({ kind: r.kind, fixedCost: r.fixed_cost, categoryId: r.category_id }, housing),
          cents: r.kind === 'income' ? amount : -amount,
        },
      ];
    const info = new Map(splits.map((s) => [s.id, s]));
    return countedParts(
      { amountCents: amount, categoryId: r.category_id },
      splits.map((s) => ({ id: s.id, categoryId: s.category_id, amountCents: Number(s.amount_cents) })),
    ).flatMap((p) => {
      const s = p.splitId === null ? undefined : info.get(p.splitId);
      const kind = s ? (s.kind ?? (p.amountCents > 0 ? 'income' : 'expense')) : r.kind;
      if (kind === 'transfer') return [];
      return [
        {
          ...base,
          kind: kind as 'income' | 'expense',
          area: s ? (s.area ?? 'personal') : r.area,
          categoryId: p.categoryId,
          fixedCost: isFixedCost({ kind: kind as 'income' | 'expense', fixedCost: r.fixed_cost, categoryId: p.categoryId }, housing),
          cents: kind === 'income' ? p.amountCents : -p.amountCents,
          ...(p.splitId !== null && { splitId: p.splitId }),
        },
      ];
    });
  });
}

/** What moved net worth since a day, by account (bug #40). `list` is `listAccounts`, so it ends at the net worth shown. */
export async function netWorthChange(db: Db, list: Pick<AccountRow, 'id' | 'hidden' | 'balanceCents'>[], since: string, today: string) {
  const history = await db
    .select({ accountId: balanceHistory.accountId, date: balanceHistory.date, balanceCents: balanceHistory.balanceCents })
    .from(balanceHistory);
  return netWorthChangeOf(list, history, since, today);
}

/** Net worth at the end of each month, from the balances recorded on each refresh. */
export async function netWorthByMonth(db: Db, months = 12) {
  const rows = await db
    .select({
      accountId: balanceHistory.accountId,
      date: balanceHistory.date,
      balanceCents: balanceHistory.balanceCents,
    })
    .from(balanceHistory)
    .innerJoin(accounts, eq(accounts.id, balanceHistory.accountId))
    .where(eq(accounts.hidden, false))
    .orderBy(asc(balanceHistory.date));
  if (rows.length === 0) return [];
  const end = new Date();
  const points: { month: string; cents: number }[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i + 1, 0));
    const cutoff = d.toISOString().slice(0, 10);
    const latest = new Map<number, number>();
    for (const row of rows) if (row.date <= cutoff) latest.set(row.accountId, row.balanceCents);
    if (latest.size === 0) continue;
    points.push({
      month: cutoff.slice(0, 7),
      cents: [...latest.values()].reduce((a, b) => a + b, 0),
    });
  }
  return points;
}

/** Brokerage holdings, with any correction you made to shares or cost basis applied. */
export async function listHoldings(db: Db) {
  const rows = await db
    .select({
      accountId: holdings.accountId,
      accountName: accountLabel,
      institutionName: accounts.institutionName,
      securityId: securities.id,
      ticker: securities.ticker,
      name: securities.name,
      type: securities.type,
      isCash: securities.isCash,
      quantity: holdings.quantity,
      price: holdings.price,
      priceDate: holdings.priceDate,
      valueCents: holdings.valueCents,
      costBasisCents: holdings.costBasisCents,
      // Flat, not nested: Drizzle turns a left-joined object into null when its first field is null.
      overrideQuantity: holdingOverrides.quantity,
      overrideCostBasisCents: holdingOverrides.costBasisCents,
      plaidQuantity: holdingOverrides.plaidQuantity,
      plaidCostBasisCents: holdingOverrides.plaidCostBasisCents,
    })
    .from(holdings)
    .innerJoin(accounts, eq(accounts.id, holdings.accountId))
    .innerJoin(securities, eq(securities.id, holdings.securityId))
    .leftJoin(holdingOverrides, and(eq(holdingOverrides.accountId, holdings.accountId), eq(holdingOverrides.securityId, holdings.securityId)))
    .where(eq(accounts.hidden, false));
  return rows
    .map(({ overrideQuantity, overrideCostBasisCents, plaidQuantity, plaidCostBasisCents, ...h }) =>
      applyOverride(
        h,
        plaidQuantity === null ? null : { quantity: overrideQuantity, costBasisCents: overrideCostBasisCents, plaidQuantity, plaidCostBasisCents },
      ),
    )
    .sort((a, b) => b.valueCents - a.valueCents);
}
export type HoldingRow = Awaited<ReturnType<typeof listHoldings>>[number];

export async function listRules(db: Db) {
  return db
    .select({
      id: rules.id,
      match: rules.match,
      accountId: rules.accountId,
      accountName: accountLabel,
      categoryId: rules.categoryId,
      categoryName: sql<string>`case when ${categories.parentId} is null then ${categories.name} else (select p.name from categories p where p.id = ${categories.parentId}) || ' · ' || ${categories.name} end`,
      emoji: categories.emoji,
    })
    .from(rules)
    .innerJoin(categories, eq(categories.id, rules.categoryId))
    .leftJoin(accounts, eq(accounts.id, rules.accountId))
    .orderBy(asc(sql`lower(${rules.match})`));
}
export type RuleRow = Awaited<ReturnType<typeof listRules>>[number];
