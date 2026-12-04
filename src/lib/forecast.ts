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
