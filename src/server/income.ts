import { and, asc, between, eq, gt, ne } from 'drizzle-orm';
import type { Db } from '@/db';
import { accounts, categories, incomeSources, transactions, user, type Area, type IncomeFrequency } from '@/db/schema';
import { incomeDates } from '@/lib/income';
import { todayIso } from '@/lib/format';

export type IncomeSourceRow = typeof incomeSources.$inferSelect & {
  categoryName: string | null;
  area: Area;
  /** The name of whoever last turned it on or off, when Tally knows. */
  enabledChangedByName: string | null;
};

export type IncomeInput = {
  name: string;
  amountCents: number;
  frequency: IncomeFrequency;
  startDate: string;
  endDate: string | null;
  categoryId: number | null;
  enabled?: boolean;
};

/** A deposit Tally counts from one of your income sources. */
export type ManualDeposit = {
  sourceId: number;
  name: string;
  date: string;
  cents: number;
  area: Area;
  categoryId: number | null;
};

const DAY = 86_400_000;
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** A deposit this many days either side of the scheduled date counts as that one. */
const WINDOW = 5;

/** The Paycheck category, the default for new income. */
async function paycheckCategory(db: Db) {
  const [row] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.kind, 'income'), eq(categories.area, 'job'), eq(categories.name, 'Paycheck')));
  return row?.id ?? null;
}

export async function listIncomeSources(db: Db): Promise<IncomeSourceRow[]> {
  const rows = await db
    .select({ s: incomeSources, categoryName: categories.name, area: categories.area, changedBy: user.name })
    .from(incomeSources)
    .leftJoin(categories, eq(categories.id, incomeSources.categoryId))
    .leftJoin(user, eq(user.id, incomeSources.enabledChangedBy))
    .orderBy(asc(incomeSources.createdAt), asc(incomeSources.id));
  return rows.map((r) => ({ ...r.s, categoryName: r.categoryName, area: r.area ?? 'job', enabledChangedByName: r.changedBy }));
}

export async function createIncomeSource(db: Db, input: IncomeInput) {
  const [row] = await db
    .insert(incomeSources)
    .values({ ...input, name: input.name.trim(), categoryId: input.categoryId ?? (await paycheckCategory(db)) })
    .returning({ id: incomeSources.id });
  return row!.id;
}

/**
 * Changes what a source is (name, amount, dates, category). Never its on/off switch: `enabled` is
 * ignored here, so saving an edit can't turn income off (QA 2026-12-18); use `setIncomeSourceEnabled`.
 */
export async function updateIncomeSource(db: Db, id: number, input: Partial<IncomeInput>) {
  const { enabled: _ignored, ...fields } = input;
  await db
    .update(incomeSources)
    .set({ ...fields, ...(fields.name !== undefined && { name: fields.name.trim() }), updatedAt: new Date() })
    .where(eq(incomeSources.id, id));
}

export async function deleteIncomeSource(db: Db, id: number) {
  await db.delete(incomeSources).where(eq(incomeSources.id, id));
}

/**
 * Turns one source on or off, noting when and by whom. Nothing is written when it's already that
 * way, so the "Turned off by …" line keeps the real change. Returns whether it changed.
 */
export async function setIncomeSourceEnabled(db: Db, id: number, enabled: boolean, by: string | null): Promise<boolean> {
  const now = new Date();
  const changed = await db
    .update(incomeSources)
    .set({ enabled, enabledChangedAt: now, enabledChangedBy: by, updatedAt: now })
    .where(and(eq(incomeSources.id, id), ne(incomeSources.enabled, enabled)))
    .returning({ id: incomeSources.id });
  return changed.length > 0;
}

/** Turns every income source on or off at once (only the ones that aren't already); returns how many changed. */
export async function setAllIncomeSources(db: Db, enabled: boolean, by: string | null = null): Promise<number> {
  const now = new Date();
  const changed = await db
    .update(incomeSources)
    .set({ enabled, enabledChangedAt: now, enabledChangedBy: by, updatedAt: now })
    .where(ne(incomeSources.enabled, enabled))
    .returning({ id: incomeSources.id });
  return changed.length;
}

/** Each on source's scheduled deposits from `from` to `to`, with no check against your transactions. */
export async function scheduledDeposits(db: Db, from: string, to: string): Promise<ManualDeposit[]> {
  const sources = (await listIncomeSources(db)).filter((s) => s.enabled);
  return sources.flatMap((s) =>
    incomeDates(s, from, to).map((date) => ({ sourceId: s.id, name: s.name, date, cents: s.amountCents, area: s.area, categoryId: s.categoryId })),
  );
}

const near = (cents: number, target: number, share: number) => Math.abs(cents - target) <= Math.max(500, Math.round(target * share));

/**
 * The account each income source is deposited into, learned from the last 180 days: the account
 * that most often has a deposit of exactly its amount (within 1%) within 5 days of a scheduled date.
 * Based on today, not on the period asked about, so every page and period agrees.
 */
async function depositAccounts(db: Db, today: string): Promise<Map<number, number>> {
  const from = shiftDay(today, -180);
  const scheduled = await scheduledDeposits(db, from, today);
  if (scheduled.length === 0) return new Map();
  const rows = await db
    .select({ date: transactions.date, amountCents: transactions.amountCents, accountId: transactions.accountId })
    .from(transactions)
    .where(and(eq(transactions.excluded, false), gt(transactions.amountCents, 0), between(transactions.date, shiftDay(from, -WINDOW), shiftDay(today, WINDOW))));
  const votes = new Map<number, Map<number, number>>();
  for (const d of scheduled) {
    const lo = shiftDay(d.date, -WINDOW);
    const hi = shiftDay(d.date, WINDOW);
    for (const t of rows) {
      if (t.date < lo || t.date > hi || !near(t.amountCents, d.cents, 0.01)) continue;
      const v = votes.get(d.sourceId) ?? new Map<number, number>();
      v.set(t.accountId, (v.get(t.accountId) ?? 0) + 1);
      votes.set(d.sourceId, v);
    }
  }
  return new Map([...votes].map(([sourceId, v]) => [sourceId, [...v].sort((a, b) => b[1] - a[1])[0]![0]]));
}

/**
 * The deposits from your income sources due from `from` to `to` (never past today) that count in
 * Cash flow: a deposit already in your accounts within 5 days of the date covers its scheduled one
 * (the same amount within 1%, or one in the same category within 25%), so nothing is counted twice.
 */
export async function manualDeposits(db: Db, from: string, to: string, today = todayIso()): Promise<ManualDeposit[]> {
  const through = to < today ? to : today;
  if (through < from) return [];
  const scheduled = await scheduledDeposits(db, from, through);
  if (scheduled.length === 0) return [];
  const received = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      amountCents: transactions.amountCents,
      kind: categories.kind,
      categoryId: transactions.categoryId,
      accountId: transactions.accountId,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        eq(transactions.excluded, false),
        eq(accounts.hidden, false),
        gt(transactions.amountCents, 0),
        between(transactions.date, shiftDay(from, -WINDOW), shiftDay(through, WINDOW)),
      ),
    );
  const used = new Set<number>();
  const covered = new Set<ManualDeposit>();
  const sorted = scheduled.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  // First the same amount (within 1%), so each deposit claims its own; then, for a raise or a
  // changed deduction, a deposit in the same category (Paycheck) within 25%.
  const pass = (fits: (d: ManualDeposit, t: (typeof received)[number]) => boolean) => {
    for (const d of sorted) {
      if (covered.has(d)) continue;
      const lo = shiftDay(d.date, -WINDOW);
      const hi = shiftDay(d.date, WINDOW);
      const hit = received.find((t) => !used.has(t.id) && t.kind !== 'transfer' && t.date >= lo && t.date <= hi && fits(d, t));
      if (hit) {
        used.add(hit.id);
        covered.add(d);
      }
    }
  };
  pass((d, t) => near(t.amountCents, d.cents, 0.01));
  // Only in the account where this income lands, so another paycheck never stands in for it.
  const home = await depositAccounts(db, today);
  pass((d, t) => d.categoryId !== null && t.categoryId === d.categoryId && t.accountId === home.get(d.sourceId) && near(t.amountCents, d.cents, 0.25));
  return sorted.filter((d) => !covered.has(d));
}

