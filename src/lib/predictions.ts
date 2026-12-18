/**
 * Predicts upcoming transactions from history: a merchant that charges (or pays) you on a steady
 * schedule — weekly, every two weeks, monthly, quarterly or yearly — is expected again on its next
 * date, for about its recent amount. Pure functions, so they are easy to test.
 */

export type HistoryRow = {
  date: string;
  amountCents: number;
  name: string;
  merchant: string | null;
  accountName: string;
  /** Marked recurring by you or a merchant rule: a looser schedule and any amount count. */
  recurring: boolean;
};

/** 'semimonthly' (the 15th and the last day) only comes from income you entered; history is never read as it. 'once' is an expected item added by hand on Upcoming. */
export type Cadence = 'once' | 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'quarterly' | 'yearly';

export type Prediction = {
  /** Names the series, for "will no longer happen": "out:netflix", "mortgage:12". */
  key: string;
  label: string;
  date: string;
  /** Negative is money out, positive is money in, like transactions. */
  amountCents: number;
  /** The amount changes from time to time, so this is a typical one. */
  approximate: boolean;
  cadence: Cadence;
  /** 'expected': a bill or income you added on Upcoming (QA 2026-12-17 #20). */
  source: 'history' | 'mortgage' | 'income' | 'expected';
  accountName: string | null;
  /** The last time it happened (history only). */
  lastDate: string | null;
  /**
   * The day it is scheduled for, when that differs from `date` (an overdue one is shown today).
   * "Paid" marks are saved against this day, so the mark still fits tomorrow.
   */
  due?: string;
};

/** The day a prediction is scheduled for (the key of a "Paid" mark). */
export const dueOf = (p: Pick<Prediction, 'date' | 'due'>) => p.due ?? p.date;

const DAY = 86_400_000;
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);
export const addDays = (iso: string, days: number) => toIso(toTime(iso) + days * DAY);
const daysBetween = (a: string, b: string) => Math.round((toTime(b) - toTime(a)) / DAY);

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
};

/** "NETFLIX.COM 866-579-7172" and "Netflix.com #123" are the same series. */
export function seriesName(row: { merchant: string | null; name: string }): string {
  return (row.merchant?.trim() || row.name)
    .toLowerCase()
    .replace(/[0-9#*]+/g, ' ')
    .replace(/[^a-z&.' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const seriesKey = (row: { merchant: string | null; name: string; amountCents: number }) =>
  `${row.amountCents < 0 ? 'out' : 'in'}:${seriesName(row)}`;

const CADENCES: { cadence: Exclude<Cadence, 'once'>; days: number; slack: number }[] = [
  { cadence: 'weekly', days: 7, slack: 1 },
  { cadence: 'biweekly', days: 14, slack: 2 },
  { cadence: 'monthly', days: 30, slack: 4 },
  { cadence: 'quarterly', days: 91, slack: 8 },
  { cadence: 'yearly', days: 365, slack: 12 },
];

/** How many times it must have happened before Tally trusts the schedule. */
const MIN_COUNT: Record<Exclude<Cadence, 'once'>, number> = { weekly: 4, biweekly: 3, semimonthly: 3, monthly: 3, quarterly: 2, yearly: 2 };

/** The same day of the month in a later month, kept inside short months (the 31st → the 30th). */
function addMonths(iso: string, months: number, day: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return toIso(Date.UTC(y, m, Math.min(day, last)));
}

type Schedule = { cadence: Exclude<Cadence, 'once'>; next: (from: string) => string; slack: number };

function scheduleOf(dates: string[], recurring: boolean): Schedule | null {
  const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i]!, d));
  if (gaps.length === 0) return null;
  const typical = median(gaps);
  const fit = CADENCES.find((c) => Math.abs(typical - c.days) <= c.slack * (recurring ? 2 : 1));
  if (!fit) return null;
  if (dates.length < MIN_COUNT[fit.cadence] - (recurring ? 1 : 0)) return null;
  // Most gaps must follow the schedule, so a few one-off visits don't look like a subscription.
  const onSchedule = gaps.filter((g) => Math.abs(g - fit.days) <= fit.slack * 2).length;
  if (onSchedule / gaps.length < (recurring ? 0.5 : 0.75)) return null;
  if (fit.cadence === 'monthly' || fit.cadence === 'quarterly' || fit.cadence === 'yearly') {
    const months = fit.cadence === 'monthly' ? 1 : fit.cadence === 'quarterly' ? 3 : 12;
    const day = median(dates.slice(-3).map((d) => Number(d.slice(8, 10))));
    return { cadence: fit.cadence, slack: fit.slack, next: (from) => addMonths(from, months, day) };
  }
  return { cadence: fit.cadence, slack: fit.slack, next: (from) => addDays(from, fit.days) };
}

/**
 * The transactions expected from `from` through `to`. A series whose last expected date passed
 * with nothing showing up is treated as stopped. `stopped` maps series keys to the day you said
 * they will no longer happen; a transaction after that day brings the series back.
 */
export function predictFromHistory(
  history: HistoryRow[],
  from: string,
  to: string,
  stopped: Map<string, string> = new Map(),
): Prediction[] {
  const groups = new Map<string, HistoryRow[]>();
  for (const row of history) {
    if (row.amountCents === 0) continue;
    const name = seriesName(row);
    if (!name) continue;
    const key = seriesKey(row);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  const out: Prediction[] = [];
  for (const [key, rows] of groups) {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    // Several charges on one day count once (a split payment, say).
    const byDay = new Map<string, HistoryRow[]>();
    for (const r of rows) byDay.set(r.date, [...(byDay.get(r.date) ?? []), r]);
    const dates = [...byDay.keys()];
    const last = rows[rows.length - 1]!;
    const stoppedOn = stopped.get(key);
    if (stoppedOn !== undefined && last.date <= stoppedOn) continue;

    const recurring = rows.some((r) => r.recurring);
    const schedule = scheduleOf(dates, recurring);
    if (!schedule) continue;

    const amounts = dates.map((d) => byDay.get(d)!.reduce((sum, r) => sum + r.amountCents, 0));
    const recent = amounts.slice(-3);
    const typical = median(recent);
    const steady = recent.every((a) => Math.abs(a - typical) <= Math.max(100, Math.abs(typical) * 0.02));
    // Without your recurring mark, the amount must stay close to its usual one (no grocery runs).
    const close = amounts.slice(-6).filter((a) => Math.abs(a - typical) <= Math.abs(typical) * 0.25).length;
    if (!recurring && close / Math.min(6, amounts.length) < 0.75) continue;

    // Walk the schedule forward from the last time it happened.
    let next = schedule.next(last.date);
    // Its date passed with nothing showing up: treat it as stopped. Due a day or two ago and not
    // in yet still counts as expected.
    if (daysBetween(next, from) > schedule.slack) continue;
    const label = last.merchant?.trim() || last.name;
    for (let guard = 0; next <= to && guard < 60; guard += 1) {
      out.push({
        key,
        label,
        date: next < from ? from : next,
        amountCents: typical,
        approximate: !steady,
        cadence: schedule.cadence,
        source: 'history',
        accountName: last.accountName,
        lastDate: last.date,
        ...(next < from && { due: next }),
      });
      next = schedule.next(next);
    }
  }
  return out;
}

export type MortgageDue = { key: string; label: string; date: string; cents: number };

/**
 * Adds the mortgages' due payments, unless one from history (the same payment seen at the bank)
 * already covers it: within 1% of the amount and 10 days of the date.
 */
export function withMortgages(predictions: Prediction[], dues: MortgageDue[], stopped: Map<string, string> = new Map()): Prediction[] {
  const out = [...predictions];
  for (const due of dues) {
    if (stopped.has(due.key)) continue;
    const covered = predictions.some(
      (p) =>
        p.amountCents < 0 &&
        Math.abs(-p.amountCents - due.cents) <= Math.max(500, due.cents * 0.01) &&
        Math.abs(daysBetween(p.date, due.date)) <= 10,
    );
    if (covered) continue;
    out.push({
      key: due.key,
      label: due.label,
      date: due.date,
      amountCents: -due.cents,
      approximate: false,
      cadence: 'monthly',
      source: 'mortgage',
      accountName: null,
      lastDate: null,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.amountCents - b.amountCents);
}

export type IncomeDue = { key: string; label: string; date: string; cents: number; cadence: Cadence };

/** Adds deposits from your income sources, unless one predicted from history (the same deposit seen at the bank) covers it. */
export function withIncome(predictions: Prediction[], dues: IncomeDue[], stopped: Map<string, string> = new Map()): Prediction[] {
  const out = [...predictions];
  for (const due of dues) {
    if (stopped.has(due.key)) continue;
    const covered = predictions.some(
      (p) => p.amountCents > 0 && Math.abs(p.amountCents - due.cents) <= Math.max(500, due.cents * 0.01) && Math.abs(daysBetween(p.date, due.date)) <= 5,
    );
    if (covered) continue;
    out.push({ key: due.key, label: due.label, date: due.date, amountCents: due.cents, approximate: false, cadence: due.cadence, source: 'income', accountName: null, lastDate: null });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.amountCents - b.amountCents);
}

export type ExpectedItem = { id: number; label: string; amountCents: number; date: string; repeat: 'none' | 'monthly' };

/** How long a bill you added stays listed (as due today) after its date, until you mark it paid. */
export const EXPECTED_GRACE_DAYS = 7;

export const expectedKey = (id: number) => `expected:${id}`;

/**
 * The bills and income you added on Upcoming (QA 2026-12-17 #20) that fall from `from` through
 * `to`: once on their date, or on the same day every month (kept inside short months). One whose
 * date passed less than `EXPECTED_GRACE_DAYS` ago is still listed, as due today, until it is
 * marked paid.
 */
export function expectedPredictions(items: ExpectedItem[], from: string, to: string): Prediction[] {
  const earliest = addDays(from, -EXPECTED_GRACE_DAYS);
  const out: Prediction[] = [];
  for (const item of items) {
    const day = Number(item.date.slice(8, 10));
    const dates: string[] = [];
    if (item.repeat === 'none') dates.push(item.date);
    else for (let m = 0, d = item.date; d <= to && m < 1200; m += 1, d = addMonths(item.date, m, day)) dates.push(d);
    for (const d of dates) {
      if (d < earliest || d > to) continue;
      out.push({
        key: expectedKey(item.id),
        label: item.label,
        date: d < from ? from : d,
        amountCents: item.amountCents,
        approximate: false,
        cadence: item.repeat === 'monthly' ? 'monthly' : 'once',
        source: 'expected',
        accountName: null,
        lastDate: null,
        ...(d < from && { due: d }),
      });
    }
  }
  return out;
}

/** `key|due` for a "Paid" mark. */
export const paidMark = (key: string, due: string) => `${key}|${due}`;

/**
 * Leaves out the expected payments marked paid or received (QA 2026-12-17 #20), and adds the
 * bills you entered, in date order. Applied last, after mortgages and income are matched against
 * history, so marking one paid never brings back a duplicate.
 */
export function withExpectedAndPaid(predictions: Prediction[], expected: Prediction[], paid: ReadonlySet<string>): Prediction[] {
  return [...predictions, ...expected]
    .filter((p) => !paid.has(paidMark(p.key, dueOf(p))))
    .sort((a, b) => a.date.localeCompare(b.date) || a.amountCents - b.amountCents);
}
