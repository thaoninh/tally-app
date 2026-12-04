import { desc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { forecastPlans, loanDetails } from '@/db/schema';
import { DEFAULT_PLAN, type ForecastPlan, type ForecastStart } from '@/lib/forecast';
import { monthPeriod, shiftMonth } from '@/lib/periods';
import { summarize } from '@/lib/summary';
import { flows, listAccounts } from './data';
import { listMortgages } from './loans';

export async function getPlan(db: Db): Promise<ForecastPlan> {
  const [row] = await db.select().from(forecastPlans).orderBy(desc(forecastPlans.id)).limit(1);
  return { ...DEFAULT_PLAN, ...((row?.plan as Partial<ForecastPlan> | undefined) ?? {}) };
}

export async function savePlan(db: Db, plan: ForecastPlan) {
  const [row] = await db.select({ id: forecastPlans.id }).from(forecastPlans).limit(1);
  if (row) await db.update(forecastPlans).set({ plan, updatedAt: new Date() }).where(eq(forecastPlans.id, row.id));
  else await db.insert(forecastPlans).values({ plan });
}

/** Where you are today, and your average month over the last six full months. */
export async function forecastStart(db: Db, today: string): Promise<ForecastStart & { averagedMonths: number }> {
  const [accounts, mortgages, scheduled] = await Promise.all([
    listAccounts(db),
    listMortgages(db, today),
    db.select({ id: loanDetails.accountId }).from(loanDetails),
  ]);
  const manualLoans = new Set(scheduled.map((s) => s.id));
  const visible = accounts.filter((a) => !a.hidden);
  const sum = (pick: (a: (typeof visible)[number]) => boolean) => visible.filter(pick).reduce((s, a) => s + a.balanceCents, 0);

  const thisMonth = today.slice(0, 7);
  const first = shiftMonth(thisMonth, -6);
  const rows = await flows(db, `${first}-01`, monthPeriod(shiftMonth(thisMonth, -1)).to);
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
  };
}
