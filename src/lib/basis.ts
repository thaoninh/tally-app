/**
 * Short captions that say what a number is based on and for which dates (QA finding 11): the same
 * "Job income" can be what actually came in this month, what your paychecks should bring a month,
 * a 6-month average or a year to date, and each needs to say which.
 */
import { shortDate } from './format';

export const BASIS = {
  /** The Income tab: amounts you entered, turned into a month. */
  expectedMonthly: 'Expected from your income sources, per month',
  /** The same, while every counted source is job income (`expectedMonthlyLabel` in `src/lib/income-switch.ts`). */
  expectedMonthlyPaychecks: 'Expected from your paychecks, per month',
  /** Forecast's starting figures. */
  sixMonthAverage: '6-month average',
  yearToDate: 'Year to date',
} as const;

const monthName = (iso: string) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

/**
 * What a Cash flow period's actual numbers cover, up to `today`:
 * "Actual, Dec 1–17" for this month so far, "Actual, Jan 1–Dec 17 (year to date)" for this year,
 * "Actual, November 2026" for a whole past month, "Actual, 2025" for a past year, and
 * "Not started yet" for a period after today.
 */
export function actualBasis(period: { from: string; to: string }, today: string): string {
  if (period.from > today) return 'Not started yet';
  const wholeYear = period.from.endsWith('-01-01') && period.to.endsWith('-12-31') && period.from.slice(0, 4) === period.to.slice(0, 4);
  if (period.to <= today) return `Actual, ${wholeYear ? period.from.slice(0, 4) : period.from.slice(0, 7) === period.to.slice(0, 7) ? monthName(period.from) : `${shortDate(period.from)}–${shortDate(period.to)}`}`;
  // Still going: up to today.
  const end = period.from.slice(0, 7) === today.slice(0, 7) ? String(Number(today.slice(8, 10))) : shortDate(today);
  // On the first day there is one day so far: "Jan 1", not "Jan 1–1".
  const days = period.from === today ? shortDate(today) : `${shortDate(period.from)}–${end}`;
  return `Actual, ${days}${wholeYear ? ` (${BASIS.yearToDate.toLowerCase()})` : ' (so far)'}`;
}
