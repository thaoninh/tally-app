/**
 * Mortgage math for loans you enter yourself. Each monthly payment first pays the month's interest
 * (balance × rate ÷ 12); the rest lowers the balance. Starting from the statement balance you typed,
 * Tally can walk forward (to today) or backward (to January, for this year's interest).
 */
export type LoanTerms = {
  ratePercent: number;
  /** Principal and interest per month. */
  paymentCents: number;
  paymentDay: number;
  statementBalanceCents: number;
  statementDate: string;
};

export type Payment = { date: string; interestCents: number; principalCents: number; balanceCents: number };

const pad = (n: number) => String(n).padStart(2, '0');
const dayIn = (y: number, m: number, day: number) => {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${pad(m)}-${pad(Math.min(day, last))}`;
};

/** Payment due dates strictly after `after` and on or before `through`. */
export function dueDates(after: string, through: string, day: number): string[] {
  const out: string[] = [];
  let y = Number(after.slice(0, 4));
  let m = Number(after.slice(5, 7));
  for (let guard = 0; guard < 1200; guard += 1) {
    const d = dayIn(y, m, day);
    if (d > through) break;
    if (d > after) out.push(d);
    m += 1;
    if (m > 12) [y, m] = [y + 1, 1];
  }
  return out;
}

export function nextDueDate(today: string, day: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  const yesterday = d.toISOString().slice(0, 10);
  return dueDates(yesterday, '9999-12-31', day)[0] ?? today;
}

const monthlyRate = (terms: LoanTerms) => terms.ratePercent / 100 / 12;

/** The payments from the statement date forward through `through`, with the balance after each. */
export function forward(terms: LoanTerms, through: string, from = terms.statementDate, startBalance = terms.statementBalanceCents): Payment[] {
  const r = monthlyRate(terms);
  let balance = startBalance;
  const out: Payment[] = [];
  for (const date of dueDates(from, through, terms.paymentDay)) {
    if (balance <= 0) break;
    const interestCents = Math.round(balance * r);
    const principalCents = Math.max(0, Math.min(terms.paymentCents - interestCents, balance));
    balance -= principalCents;
    out.push({ date, interestCents, principalCents, balanceCents: balance });
  }
  return out;
}

/** The balance at the end of `date`, walking forward or backward from the statement. */
export function balanceOn(terms: LoanTerms, date: string): number {
  if (date >= terms.statementDate) {
    return forward(terms, date).at(-1)?.balanceCents ?? terms.statementBalanceCents;
  }
  const r = monthlyRate(terms);
  let balance = terms.statementBalanceCents;
  for (const due of dueDates(date, terms.statementDate, terms.paymentDay).reverse()) {
    balance = Math.round((balance + terms.paymentCents) / (1 + r));
  }
  return balance;
}

/** Interest paid in a calendar year, by the schedule (an estimate: your lender's 1098 is exact). */
export function interestInYear(terms: LoanTerms, year: number, through = `${year}-12-31`): number {
  const start = `${year - 1}-12-31`;
  return forward(terms, through, start, balanceOn(terms, start)).reduce((sum, p) => sum + p.interestCents, 0);
}

export type Payoff = { date: string; months: number; interestCents: number } | null;

/** When the loan is paid off by the schedule, and the interest still to pay. Null if it never is. */
export function payoff(terms: LoanTerms, today: string): Payoff {
  const start = balanceOn(terms, today);
  if (start <= 0) return { date: today, months: 0, interestCents: 0 };
  if (terms.paymentCents <= Math.round(start * monthlyRate(terms))) return null;
  const payments = forward(terms, '2126-12-31', today, start);
  const last = payments.at(-1);
  if (!last || last.balanceCents > 0) return null;
  return { date: last.date, months: payments.length, interestCents: payments.reduce((s, p) => s + p.interestCents, 0) };
}
