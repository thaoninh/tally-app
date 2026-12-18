import { monthAbbr, money, monthLabel } from './format';
import { MAX_AMOUNT_CENTS } from './amount-limit';
import { shiftMonth } from './periods';

/** A life event: a one-time amount in a year, or a monthly change from a year on (until an end year). */
export type ForecastEvent = {
  id: string;
  label: string;
  year: number;
  kind: 'once' | 'monthly';
  /** Positive is money in (inheritance, new rental), negative is money out (buy a car, childcare). */
  amountCents: number;
  /** For monthly events: the last year it applies; null for "from then on". */
  endYear: number | null;
};

export type ForecastPlan = {
  currentAge: number | null;
  retireAge: number;
  years: number;
  investReturnPct: number;
  homeGrowthPct: number;
  /** Yearly raise on income. */
  raisePct: number;
  /** Yearly rise in spending. */
  inflationPct: number;
  /** Spending in retirement, as a percent of spending before. */
  retireSpendingPct: number;
  /** Your own monthly figures instead of the recent averages; null uses the averages. */
  jobIncomeCents: number | null;
  otherIncomeCents: number | null;
  spendingCents: number | null;
  events: ForecastEvent[];
};

export const DEFAULT_PLAN: ForecastPlan = {
  currentAge: null,
  retireAge: 60,
  years: 30,
  investReturnPct: 6,
  homeGrowthPct: 3,
  raisePct: 3,
  inflationPct: 3,
  retireSpendingPct: 80,
  jobIncomeCents: null,
  otherIncomeCents: null,
  spendingCents: null,
  events: [],
};

export type ForecastStart = {
  /** First month of the forecast, "YYYY-MM". */
  month: string;
  cashCents: number;
  investCents: number;
  realEstateCents: number;
  /** Credit cards and other debts that aren't scheduled loans, as a positive number. */
  otherDebtCents: number;
  mortgages: { name: string; balanceCents: number; ratePercent: number; paymentCents: number }[];
  /** Recent monthly averages. Mortgage payments are part of spending. */
  jobIncomeCents: number;
  otherIncomeCents: number;
  spendingCents: number;
};

export type ForecastYear = {
  year: number;
  age: number | null;
  netWorthCents: number;
  cashCents: number;
  investCents: number;
  realEstateCents: number;
  debtCents: number;
  incomeCents: number;
  spendingCents: number;
  retired: boolean;
};

export type ForecastResult = {
  years: ForecastYear[];
  /** The year your savings would run out, or null if they last. */
  runsOutYear: number | null;
  payoffs: { name: string; year: number }[];
  retireYear: number | null;
};

const monthly = (pct: number) => Math.pow(1 + pct / 100, 1 / 12) - 1;

export function runForecast(start: ForecastStart, plan: ForecastPlan): ForecastResult {
  const startYear = Number(start.month.slice(0, 4));
  const startMonth = Number(start.month.slice(5, 7)) - 1;
  const months = Math.max(1, Math.round(plan.years)) * 12;
  const rInvest = monthly(plan.investReturnPct);
  const rHome = monthly(plan.homeGrowthPct);
  const job = plan.jobIncomeCents ?? start.jobIncomeCents;
  const other = plan.otherIncomeCents ?? start.otherIncomeCents;
  const spend = plan.spendingCents ?? start.spendingCents;
  const retireYear = plan.currentAge === null ? null : startYear + Math.ceil(plan.retireAge - plan.currentAge);

  let cash = start.cashCents;
  let invest = start.investCents;
  let homes = start.realEstateCents;
  const loans = start.mortgages.map((m) => ({ ...m, paidOff: m.balanceCents <= 0 }));
  const payoffs: { name: string; year: number }[] = [];
  let runsOutYear: number | null = null;
  const out: ForecastYear[] = [];
  let yearIncome = 0;
  let yearSpending = 0;

  for (let i = 0; i < months; i++) {
    const abs = startMonth + i;
    const year = startYear + Math.floor(abs / 12);
    const yearsIn = i / 12;
    const retired = retireYear !== null && year >= retireYear;

    let income = (retired ? 0 : job * Math.pow(1 + plan.raisePct / 100, yearsIn)) + other * Math.pow(1 + plan.raisePct / 100, yearsIn);
    let spending = spend * Math.pow(1 + plan.inflationPct / 100, yearsIn) * (retired ? plan.retireSpendingPct / 100 : 1);
    // A paid-off mortgage's payment stops (it was part of spending).
    for (const l of loans) if (l.paidOff) spending -= l.paymentCents;
    spending = Math.max(0, spending);

    let once = 0;
    for (const e of plan.events) {
      if (e.kind === 'once' && e.year === year && abs % 12 === 0) once += e.amountCents;
      if (e.kind === 'monthly' && year >= e.year && (e.endYear === null || year <= e.endYear)) {
        if (e.amountCents >= 0) income += e.amountCents;
        else spending -= e.amountCents;
      }
    }
    // A one-time event in the starting year happens in the first month.
    if (i === 0) for (const e of plan.events) if (e.kind === 'once' && e.year === year && startMonth !== 0) once += e.amountCents;

    // Growth, then this month's surplus is invested (a shortfall comes out of investments, then cash).
    invest = invest > 0 ? invest * (1 + rInvest) : invest;
    homes *= 1 + rHome;
    invest += income - spending + once;
    if (invest < 0) {
      cash += invest;
      invest = 0;
    }
    if (cash < 0 && runsOutYear === null) runsOutYear = year;

    for (const l of loans) {
      if (l.paidOff) continue;
      const interest = l.balanceCents * (l.ratePercent / 100 / 12);
      l.balanceCents = Math.max(0, l.balanceCents + interest - l.paymentCents);
      if (l.balanceCents === 0) {
        l.paidOff = true;
        payoffs.push({ name: l.name, year });
      }
    }

    yearIncome += income + Math.max(0, once);
    yearSpending += spending + Math.max(0, -once);
    const lastOfYear = abs % 12 === 11 || i === months - 1;
    if (lastOfYear) {
      const debt = start.otherDebtCents + loans.reduce((s, l) => s + l.balanceCents, 0);
      out.push({
        year,
        age: plan.currentAge === null ? null : Math.floor(plan.currentAge + (year - startYear)),
        netWorthCents: Math.round(cash + invest + homes - debt),
        cashCents: Math.round(cash),
        investCents: Math.round(invest),
        realEstateCents: Math.round(homes),
        debtCents: Math.round(debt),
        incomeCents: Math.round(yearIncome),
        spendingCents: Math.round(yearSpending),
        retired,
      });
      yearIncome = 0;
      yearSpending = 0;
    }
  }
  return { years: out, runsOutYear, payoffs, retireYear };
}

/* ---------- What a plan may hold (the page and the server check the same limits) ---------- */

type NumberKey = 'currentAge' | 'retireAge' | 'years' | 'investReturnPct' | 'homeGrowthPct' | 'raisePct' | 'inflationPct' | 'retireSpendingPct';
type Limit = { label: string; min: number; max: number; percent: boolean; whole: boolean; warnBelow?: number; warnAbove?: number };

/**
 * Sane bounds for each assumption. Typing 71 for a 7.1% return used to project past $999M; anything
 * outside these is refused with a message, and the `warn*` ranges are allowed but called out.
 */
export const PLAN_LIMITS: Record<NumberKey, Limit> = {
  currentAge: { label: 'Your age', min: 0, max: 120, percent: false, whole: true },
  retireAge: { label: 'Retire at age', min: 0, max: 120, percent: false, whole: true },
  years: { label: 'Years to show', min: 1, max: 80, percent: false, whole: true },
  investReturnPct: { label: 'Investment return', min: -50, max: 30, percent: true, whole: false, warnBelow: -10, warnAbove: 12 },
  homeGrowthPct: { label: 'Home values grow', min: -20, max: 20, percent: true, whole: false, warnBelow: -5, warnAbove: 8 },
  raisePct: { label: 'Yearly raise', min: -20, max: 20, percent: true, whole: false, warnBelow: -5, warnAbove: 10 },
  inflationPct: { label: 'Spending rises', min: 0, max: 20, percent: true, whole: false, warnAbove: 8 },
  retireSpendingPct: { label: 'Retirement spending', min: 0, max: 300, percent: true, whole: false, warnAbove: 150 },
};

/** Life events: from this year up to this many years ahead, and at most this much each. */
export const EVENT_MAX_YEARS_AHEAD = 80;
export const EVENT_MAX_CENTS = MAX_AMOUNT_CENTS;
export const MONTHLY_MAX_CENTS = MAX_AMOUNT_CENTS;

const show = (l: Limit, n: number) => `${n}${l.percent ? '%' : ''}`;

/**
 * What was typed in an assumption field: the number, or why it can't be used. Decimals are kept
 * ("7.1" is 7.1, and "7." while typing is 7), a "%" is allowed, and anything outside PLAN_LIMITS is
 * refused rather than quietly changed.
 */
export function readPlanNumber(key: NumberKey, text: string): { value: number | null; error: string | null } {
  const l = PLAN_LIMITS[key];
  const t = text.trim().replace(/%$/, '').replace(/^\+/, '').replace('−', '-').trim();
  if (t === '') return key === 'currentAge' ? { value: null, error: null } : { value: null, error: `Enter ${l.label.toLowerCase()}.` };
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return { value: null, error: `${l.label}: enter a number${l.percent ? ', like 7.5' : ''}.` };
  const n = Number(t);
  if (l.whole && !Number.isInteger(n)) return { value: null, error: `${l.label}: enter a whole number.` };
  const error = checkPlanNumber(key, n);
  return error ? { value: null, error } : { value: n, error: null };
}

/** Why a plan number is out of bounds, or null when it's fine. */
export function checkPlanNumber(key: NumberKey, n: number): string | null {
  const l = PLAN_LIMITS[key];
  if (!Number.isFinite(n)) return `${l.label}: enter a number.`;
  if (n < l.min || n > l.max) return `${l.label} must be between ${show(l, l.min)} and ${show(l, l.max)}.`;
  return null;
}

/** Assumptions that are allowed but unusual, so the projection isn't trusted by accident. */
export function planWarnings(plan: ForecastPlan): string[] {
  const out: string[] = [];
  for (const key of Object.keys(PLAN_LIMITS) as NumberKey[]) {
    const l = PLAN_LIMITS[key];
    const v = plan[key];
    if (v === null) continue;
    if (l.warnAbove !== undefined && v > l.warnAbove) out.push(`${l.label} of ${show(l, v)} is higher than usual (most plans use ${show(l, l.warnAbove)} or less), so the projection may look better than it will be.`);
    if (l.warnBelow !== undefined && v < l.warnBelow) out.push(`${l.label} of ${show(l, v)} is lower than usual.`);
  }
  if (plan.currentAge !== null && plan.retireAge <= plan.currentAge) out.push('Retire at age is not after your age, so the plan starts in retirement.');
  return out;
}

export type EventDraft = { label: string; year: string; kind: ForecastEvent['kind']; direction: 'in' | 'out'; amount: string; endYear: string };

/**
 * The first year a life event can be in: the year the forecast starts (next month), so this year
 * except in December. An event before it would never show up in the projection.
 */
export const firstForecastYear = (today: string) => Number(shiftMonth(today.slice(0, 7), 1).slice(0, 4));

/** Why a life event can't be added, or null. Years from the forecast's first year on; the amount above zero (in or out is picked apart). */
export function checkEvent(e: Omit<ForecastEvent, 'id'>, firstYear: number): string | null {
  const last = firstYear + EVENT_MAX_YEARS_AHEAD;
  if (!e.label.trim()) return 'Give the event a name.';
  if (!Number.isInteger(e.year)) return 'Enter the year it happens, like 2028.';
  if (e.year < firstYear) return `The forecast starts in ${firstYear}, so use ${firstYear} or later.`;
  if (e.year > last) return `Pick a year up to ${last}.`;
  if (!Number.isInteger(e.amountCents) || e.amountCents === 0) return 'Enter an amount above zero.';
  const max = e.kind === 'monthly' ? MONTHLY_MAX_CENTS : EVENT_MAX_CENTS;
  if (Math.abs(e.amountCents) > max) return `The amount must be ${money(max)} or less.`;
  if (e.endYear !== null) {
    if (e.kind !== 'monthly') return 'Only a monthly event has an end year.';
    if (!Number.isInteger(e.endYear) || e.endYear < e.year) return `“Until” must be ${e.year} or later.`;
    if (e.endYear > last) return `Pick an end year up to ${last}.`;
  }
  return null;
}

/** "4,250.00" or "$4250" → cents, using whole numbers only (no floating-point money). */
export function readDollars(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  const m = /^(\d+)(?:\.(\d{0,2}))?$/.exec(clean);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

/** The event the Life events form describes, or the message to show under it. */
export function readEventDraft(d: EventDraft, firstYear: number): { event: Omit<ForecastEvent, 'id'> } | { error: string } {
  const amountText = d.amount.trim();
  if (/^[-−]/.test(amountText)) return { error: 'Enter the amount without a minus sign, then choose Money in or Money out.' };
  if (!amountText) return { error: 'Enter an amount above zero.' };
  const cents = readDollars(amountText);
  if (cents === null) return { error: 'Enter the amount as a number, like 40000 or 1,250.50.' };
  if (!/^\d{4}$/.test(d.year.trim())) return { error: 'Enter the year it happens, like 2028.' };
  const endText = d.kind === 'monthly' ? d.endYear.trim() : '';
  if (endText && !/^\d{4}$/.test(endText)) return { error: 'Enter “until” as a year, like 2035, or leave it empty.' };
  const event = {
    label: d.label.trim(),
    year: Number(d.year.trim()),
    kind: d.kind,
    amountCents: d.direction === 'out' ? -cents : cents,
    endYear: endText ? Number(endText) : null,
  };
  const error = checkEvent(event, firstYear);
  return error ? { error } : { event };
}

/**
 * Problems with a plan about to be saved. Events already in the saved plan keep their year even once it
 * has passed (a plan made last year still saves); new or changed ones must be in the forecast's years.
 */
export function checkPlan(plan: ForecastPlan, saved: ForecastPlan, firstYear: number): string[] {
  const out: string[] = [];
  for (const key of Object.keys(PLAN_LIMITS) as NumberKey[]) {
    const v = plan[key];
    if (v === null) continue;
    const e = checkPlanNumber(key, v);
    if (e) out.push(e);
  }
  const before = new Map(saved.events.map((e) => [e.id, e]));
  for (const e of plan.events) {
    const old = before.get(e.id);
    const unchanged = old && old.year === e.year && old.endYear === e.endYear && old.amountCents === e.amountCents && old.kind === e.kind;
    const problem = checkEvent(e, unchanged ? Math.min(firstYear, e.year) : firstYear);
    if (problem) out.push(`${e.label.trim() || 'A life event'}: ${problem}`);
  }
  return out;
}

/* ---------- What changed (shown before saving, and before starting over) ---------- */

const FIELD_TEXT: { key: keyof ForecastPlan; label: string; text: (p: ForecastPlan) => string }[] = [
  { key: 'currentAge', label: 'Your age', text: (p) => (p.currentAge === null ? 'blank' : String(p.currentAge)) },
  { key: 'retireAge', label: 'Retire at age', text: (p) => String(p.retireAge) },
  { key: 'years', label: 'Years to show', text: (p) => String(p.years) },
  { key: 'investReturnPct', label: 'Investment return', text: (p) => `${p.investReturnPct}%` },
  { key: 'homeGrowthPct', label: 'Home values grow', text: (p) => `${p.homeGrowthPct}%` },
  { key: 'raisePct', label: 'Yearly raise', text: (p) => `${p.raisePct}%` },
  { key: 'inflationPct', label: 'Spending rises', text: (p) => `${p.inflationPct}%` },
  { key: 'retireSpendingPct', label: 'Retirement spending', text: (p) => `${p.retireSpendingPct}%` },
  { key: 'jobIncomeCents', label: 'Job income', text: (p) => (p.jobIncomeCents === null ? 'recent average' : `${money(p.jobIncomeCents)}/mo`) },
  { key: 'otherIncomeCents', label: 'Other income', text: (p) => (p.otherIncomeCents === null ? 'recent average' : `${money(p.otherIncomeCents)}/mo`) },
  { key: 'spendingCents', label: 'Spending', text: (p) => (p.spendingCents === null ? 'recent average' : `${money(p.spendingCents)}/mo`) },
];

/** Each difference between two plans in words, e.g. "Investment return 7% → 6%", "Removed: 🚗 New car (2028)". */
export function planChanges(before: ForecastPlan, after: ForecastPlan): string[] {
  const out: string[] = [];
  for (const f of FIELD_TEXT) if (f.text(before) !== f.text(after)) out.push(`${f.label} ${f.text(before)} → ${f.text(after)}`);
  const ids = new Set(after.events.map((e) => e.id));
  const old = new Map(before.events.map((e) => [e.id, e]));
  for (const e of before.events) if (!ids.has(e.id)) out.push(`Removed: ${e.label} (${e.year})`);
  for (const e of after.events) {
    const was = old.get(e.id);
    if (!was) out.push(`Added: ${e.label} (${e.year})`);
    // Field by field: the database hands keys back in its own order, so JSON text can differ for the same event.
    else if (was.label !== e.label || was.year !== e.year || was.kind !== e.kind || was.amountCents !== e.amountCents || was.endYear !== e.endYear)
      out.push(`Changed: ${e.label} (${e.year})`);
  }
  return out;
}

/** The months Forecast's starting averages cover (the last six full months): "Jun–Nov 2026". */
export type AveragedMonths = { first: string; last: string; months: number };

export function averagedRange(averaged: Pick<AveragedMonths, 'first' | 'last'>): string {
  const short = (ym: string) => `${monthAbbr(ym)} ${ym.slice(0, 4)}`;
  return averaged.first === averaged.last
    ? monthLabel(averaged.first)
    : averaged.first.slice(0, 4) === averaged.last.slice(0, 4)
      ? `${monthAbbr(averaged.first)}–${short(averaged.last)}`
      : `${short(averaged.first)}–${short(averaged.last)}`;
}

/**
 * What the Forecast's starting point is based on (QA 2026-12-18 B9): the headline moves when these
 * live inputs move, even with the assumptions unchanged (an account refreshes, a paycheck on the
 * Income tab is turned off, an old month gets a category). "Starts from your balances on Dec 17,
 * 2026 and your average month from Jun–Nov 2026 (6 months) …".
 */
export function forecastBasis(asOf: string, averaged: AveragedMonths): string {
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${asOf}T00:00:00Z`));
  const n = `${averaged.months} month${averaged.months === 1 ? '' : 's'} with data`;
  return `Starts from your balances on ${day} and your average month over ${averagedRange(averaged)} (${n}, including Income-tab income that is on). These change as accounts refresh or income is turned on or off, so the forecast can move without any change here.`;
}

/**
 * The line under an "Each month" field (Job income, Other income, Spending), saying where its gray
 * number comes from (QA 2026-12-18 A6): the average month over the months `forecastStart` averaged,
 * which the forecast uses while the field is blank. "Blank uses your average month, Jun–Nov 2026:
 * $8,512.34"; when fewer of those months had any data, it says how many it was averaged over.
 */
export function monthlyAverageCaption(averaged: AveragedMonths, averageCents: number, blank: boolean): string {
  const [fy, fm] = averaged.first.split('-').map(Number) as [number, number];
  const [ly, lm] = averaged.last.split('-').map(Number) as [number, number];
  const span = ly * 12 + lm - (fy * 12 + fm) + 1;
  const fewer = averaged.months < span ? ` (${averaged.months} month${averaged.months === 1 ? '' : 's'} with data)` : '';
  return `${blank ? 'Blank uses your' : 'Your'} average month, ${averagedRange(averaged)}${fewer}: ${money(averageCents)}`;
}
