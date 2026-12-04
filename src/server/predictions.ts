import { and, desc, eq, gte } from 'drizzle-orm';
import type { Db } from '@/db';
import { accountLabel, accounts, categories, incomeSources, loanDetails, stoppedPredictions, transactions } from '@/db/schema';
import { balanceOn, dueDates, type LoanTerms } from '@/lib/loan';
import { money, todayIso } from '@/lib/format';
import { addDays, predictFromHistory, seriesKey, withIncome, withMortgages, type Cadence, type IncomeDue, type MortgageDue, type Prediction } from '@/lib/predictions';
import { listIncomeSources } from './income';
import { FREQUENCY_LABELS, incomeDates } from '@/lib/income';

/** How far back Tally looks for patterns: long enough to see a yearly charge twice. */
const HISTORY_DAYS = 400;

async function stoppedMap(db: Db) {
  const rows = await db.select({ key: stoppedPredictions.key, stoppedOn: stoppedPredictions.stoppedOn }).from(stoppedPredictions);
  return new Map(rows.map((r) => [r.key, r.stoppedOn]));
}

async function mortgageDues(db: Db, from: string, to: string): Promise<MortgageDue[]> {
  const loans = await db
    .select({ d: loanDetails, name: accountLabel })
    .from(loanDetails)
    .innerJoin(accounts, eq(accounts.id, loanDetails.accountId))
    .where(eq(accounts.hidden, false));
  const dues: MortgageDue[] = [];
  for (const { d, name } of loans) {
    const terms: LoanTerms = {
      ratePercent: d.ratePercent,
      paymentCents: d.paymentCents,
      paymentDay: d.paymentDay,
      statementBalanceCents: d.statementBalanceCents,
      statementDate: d.statementDate,
    };
    for (const date of dueDates(addDays(from, -1), to, d.paymentDay)) {
      if (balanceOn(terms, addDays(date, -1)) <= 0) continue;
      dues.push({ key: `mortgage:${d.accountId}`, label: `${name} payment`, date, cents: d.paymentCents + d.escrowCents });
    }
  }
  return dues;
}

/** The transactions Tally expects in the `days` days starting today. */
export async function upcomingPredictions(db: Db, days = 7, today = todayIso()): Promise<Prediction[]> {
  const to = addDays(today, days - 1);
  const history = await db
    .select({
      date: transactions.date,
      amountCents: transactions.amountCents,
      name: transactions.name,
      merchant: transactions.merchant,
      recurring: transactions.recurring,
      accountName: accountLabel,
      kind: categories.kind,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(and(eq(transactions.excluded, false), eq(accounts.hidden, false), gte(transactions.date, addDays(today, -HISTORY_DAYS))))
    .orderBy(desc(transactions.date));
  const stopped = await stoppedMap(db);
  // Moving money between your own accounts shows up twice (out of one, into the other): keep the out side.
  const rows = history.filter((r) => !(r.kind === 'transfer' && r.amountCents > 0));
  const fromHistory = predictFromHistory(rows, today, to, stopped);
  return withIncome(withMortgages(fromHistory, await mortgageDues(db, today, to), stopped), await incomeDues(db, today, to), stopped);
}

/** Deposits from the income sources you entered (the ones that are on). */
async function incomeDues(db: Db, from: string, to: string): Promise<IncomeDue[]> {
  const sources = (await listIncomeSources(db)).filter((s) => s.enabled);
  // Twice a month shows as about every two weeks.
  const cadence = (f: (typeof sources)[number]['frequency']): Cadence => (f === 'semimonthly' ? 'biweekly' : f);
  return sources.flatMap((s) =>
    incomeDates(s, from, to).map((date) => ({ key: `income:${s.id}`, label: s.name, date, cents: s.amountCents, cadence: cadence(s.frequency) })),
  );
}

/** "Will no longer happen": the series is left out of predictions and the weekly notification. */
export async function stopPrediction(db: Db, p: { key: string; label: string; amountCents: number }, today = todayIso()) {
  const values = { key: p.key, label: p.label, amountCents: p.amountCents, stoppedOn: today };
  await db.insert(stoppedPredictions).values(values).onConflictDoUpdate({ target: stoppedPredictions.key, set: values });
}

/** Expect it again. */
export async function resumePrediction(db: Db, key: string) {
  await db.delete(stoppedPredictions).where(eq(stoppedPredictions.key, key));
}

export async function listStoppedPredictions(db: Db) {
  return db.select().from(stoppedPredictions).orderBy(desc(stoppedPredictions.createdAt));
}

export type PredictionDetail = {
  key: string;
  label: string;
  source: Prediction['source'];
  /** The next few times it is expected (none while stopped). */
  next: Prediction[];
  stopped: { stoppedOn: string; amountCents: number } | null;
  /** The past transactions the prediction is made from, newest first. */
  history: { id: number; date: string; amountCents: number; name: string; merchant: string | null; accountName: string; pending: boolean }[];
  /** Where a mortgage or income prediction comes from. */
  origin: { title: string; lines: string[]; href: string } | null;
};

/** Everything behind one prediction: its next dates, amount, and the transactions it is based on. */
export async function predictionDetail(db: Db, key: string, today = todayIso()): Promise<PredictionDetail | null> {
  const next = (await upcomingPredictions(db, 120, today)).filter((p) => p.key === key).slice(0, 6);
  const [stoppedRow] = await db.select().from(stoppedPredictions).where(eq(stoppedPredictions.key, key));
  const stopped = stoppedRow ? { stoppedOn: stoppedRow.stoppedOn, amountCents: stoppedRow.amountCents } : null;

  if (key.startsWith('mortgage:') || key.startsWith('income:')) {
    const id = Number(key.split(':')[1]);
    if (!Number.isInteger(id)) return null;
    let origin: PredictionDetail['origin'] = null;
    let label = next[0]?.label ?? stoppedRow?.label ?? null;
    if (key.startsWith('mortgage:')) {
      const [m] = await db
        .select({ d: loanDetails, name: accountLabel })
        .from(loanDetails)
        .innerJoin(accounts, eq(accounts.id, loanDetails.accountId))
        .where(eq(loanDetails.accountId, id));
      if (m) {
        label ??= `${m.name} payment`;
        origin = {
          title: 'From your mortgage’s schedule',
          lines: [
            `${m.d.lender ?? m.name}, due on day ${m.d.paymentDay} of each month`,
            `Principal and interest ${money(m.d.paymentCents)}${m.d.escrowCents ? ` + escrow ${money(m.d.escrowCents)}` : ''}`,
          ],
          href: '/mortgages',
        };
      }
    } else {
      const [src] = await db.select().from(incomeSources).where(eq(incomeSources.id, id));
      if (src) {
        label ??= src.name;
        origin = {
          title: 'From income you entered',
          lines: [`${money(src.amountCents)}, ${FREQUENCY_LABELS[src.frequency].toLowerCase()}`, `Since ${src.startDate}${src.endDate ? `, until ${src.endDate}` : ''}`],
          href: '/income',
        };
      }
    }
    if (!label) return null;
    return { key, label, source: key.startsWith('mortgage:') ? 'mortgage' : 'income', next, stopped, history: [], origin };
  }

  const rows = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      amountCents: transactions.amountCents,
      name: transactions.name,
      merchant: transactions.merchant,
      pending: transactions.pending,
      accountName: accountLabel,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(and(eq(transactions.excluded, false), eq(accounts.hidden, false), gte(transactions.date, addDays(today, -HISTORY_DAYS))))
    .orderBy(desc(transactions.date), desc(transactions.id));
  const history = rows.filter((r) => r.amountCents !== 0 && seriesKey(r) === key);
  const label = next[0]?.label ?? stoppedRow?.label ?? (history[0] ? history[0].merchant?.trim() || history[0].name : null);
  if (!label) return null;
  return { key, label, source: 'history', next, stopped, history, origin: null };
}
