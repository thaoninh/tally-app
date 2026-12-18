import { desc, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@/db';
import { forecastPlans, loanDetails } from '@/db/schema';
import { checkPlan, DEFAULT_PLAN, forecastBasis, firstForecastYear, EVENT_MAX_CENTS, MONTHLY_MAX_CENTS, PLAN_LIMITS, type AveragedMonths, type ForecastPlan, type ForecastStart } from '@/lib/forecast';
import { todayIso } from '@/lib/format';
import { monthPeriod, shiftMonth } from '@/lib/periods';
import { summarize } from '@/lib/summary';
import { flows, listAccounts } from './data';
import { listMortgages } from './loans';

export async function getPlan(db: Db): Promise<ForecastPlan> {
  const [row] = await db.select().from(forecastPlans).orderBy(desc(forecastPlans.id)).limit(1);
  return { ...DEFAULT_PLAN, ...((row?.plan as Partial<ForecastPlan> | undefined) ?? {}) };
}

/** Saved versions kept, newest first, so a save can be undone. */
const KEEP_VERSIONS = 10;

/**
 * Saves the plan as a new version (the newest row is the plan) and keeps the last few, so the page can
 * offer Undo after saving. Refuses a plan outside PLAN_LIMITS, or a new life event in a past year.
 */
export async function savePlan(db: Db, plan: ForecastPlan, today = todayIso()): Promise<{ version: number }> {
  const problems = checkPlan(plan, await getPlan(db), firstForecastYear(today));
  if (problems.length) throw new Error(problems.slice(0, 2).join(' '));
  const [row] = await db.insert(forecastPlans).values({ plan }).returning({ id: forecastPlans.id });
  const keep = await db.select({ id: forecastPlans.id }).from(forecastPlans).orderBy(desc(forecastPlans.id)).limit(KEEP_VERSIONS);
  await db.delete(forecastPlans).where(lt(forecastPlans.id, keep.at(-1)!.id));
  return { version: row!.id };
}

/**
 * Undo a save: drops that version so the one before it is the plan again (the starting assumptions,
 * if it was the first save). Refused once someone has saved again since.
 */
export async function undoPlanSave(db: Db, version: number): Promise<void> {
  const [newest] = await db.select({ id: forecastPlans.id }).from(forecastPlans).orderBy(desc(forecastPlans.id)).limit(1);
  if (!newest || newest.id !== version) throw new Error('The plan was saved again since then, so this can’t be undone. Change it back on the page instead.');
  await db.delete(forecastPlans).where(eq(forecastPlans.id, version));
}

const money100M = (n: number) => z.number().int().min(-n).max(n);

/** The server's check of a plan sent by the page (same limits as PLAN_LIMITS). */
export const forecastPlanSchema = z.object({
  currentAge: z.number().int().min(PLAN_LIMITS.currentAge.min).max(PLAN_LIMITS.currentAge.max).nullable(),
  retireAge: z.number().int().min(PLAN_LIMITS.retireAge.min).max(PLAN_LIMITS.retireAge.max),
  years: z.number().int().min(PLAN_LIMITS.years.min).max(PLAN_LIMITS.years.max),
  investReturnPct: z.number().min(PLAN_LIMITS.investReturnPct.min).max(PLAN_LIMITS.investReturnPct.max),
  homeGrowthPct: z.number().min(PLAN_LIMITS.homeGrowthPct.min).max(PLAN_LIMITS.homeGrowthPct.max),
  raisePct: z.number().min(PLAN_LIMITS.raisePct.min).max(PLAN_LIMITS.raisePct.max),
  inflationPct: z.number().min(PLAN_LIMITS.inflationPct.min).max(PLAN_LIMITS.inflationPct.max),
  retireSpendingPct: z.number().min(PLAN_LIMITS.retireSpendingPct.min).max(PLAN_LIMITS.retireSpendingPct.max),
  jobIncomeCents: z.number().int().min(0).max(MONTHLY_MAX_CENTS).nullable(),
  otherIncomeCents: z.number().int().min(0).max(MONTHLY_MAX_CENTS).nullable(),
  spendingCents: z.number().int().min(0).max(MONTHLY_MAX_CENTS).nullable(),
  events: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        label: z.string().trim().min(1, 'Give each life event a name.').max(80),
        year: z.number().int().min(1900).max(2200),
        kind: z.enum(['once', 'monthly']),
        amountCents: money100M(EVENT_MAX_CENTS).refine((n) => n !== 0, 'Each life event needs an amount above zero.'),
        endYear: z.number().int().min(1900).max(2200).nullable(),
      }),
    )
    .max(50),
});

/** Where you are today, and your average month over the last six full months. */
export async function forecastStart(db: Db, today: string): Promise<ForecastStart & { averagedMonths: number; averaged: AveragedMonths; basis: string }> {
  const [accounts, mortgages, scheduled] = await Promise.all([
    listAccounts(db),
    listMortgages(db, today),
    db.select({ id: loanDetails.accountId }).from(loanDetails),
  ]);
  const manualLoans = new Set(scheduled.map((s) => s.id));
  const visible = accounts.filter((a) => !a.hidden);
  const sum = (pick: (a: (typeof visible)[number]) => boolean) => visible.filter(pick).reduce((s, a) => s + a.balanceCents, 0);

  const thisMonth = today.slice(0, 7);
  // The last six full months, in a fixed window, so the same day and data always give the same start.
  const first = shiftMonth(thisMonth, -6);
  const last = shiftMonth(thisMonth, -1);
  const rows = await flows(db, `${first}-01`, monthPeriod(last).to, today);
  const monthsWithData = new Set(rows.map((r) => r.month)).size || 1;
  const s = summarize(rows);
  return {
    month: shiftMonth(thisMonth, 1),
    cashCents: sum((a) => a.type === 'checking' || a.type === 'savings' || (a.type === 'other' && a.balanceCents > 0)),
    investCents: sum((a) => a.type === 'investment' || a.type === 'retirement'),
    realEstateCents: sum((a) => a.type === 'real_estate'),
    otherDebtCents: -sum((a) => (a.type === 'credit_card' || a.type === 'loan' || (a.type === 'other' && a.balanceCents < 0)) && !manualLoans.has(a.id)),
    mortgages: mortgages
      .filter((m) => !m.hidden)
      .map((m) => ({ name: m.name, balanceCents: m.balanceCents, ratePercent: m.ratePercent, paymentCents: m.paymentCents })),
    jobIncomeCents: Math.round(s.job / monthsWithData),
    otherIncomeCents: Math.round((s.income - s.job) / monthsWithData),
    spendingCents: Math.round(s.spending / monthsWithData),
    averagedMonths: monthsWithData,
    averaged: { first, last, months: monthsWithData },
    basis: forecastBasis(today, { first, last, months: monthsWithData }),
  };
}
