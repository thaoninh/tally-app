import type { WatchItem } from './news';
import { summarizeReport, type ReportSummary, type ReportTxn } from './report';

/**
 * The News feed's "This year": year to date next to the same days last year, and a look ahead
 * (the rest of this year, or next year once the year is nearly over). Totals come from
 * {@link summarizeReport} over counted transactions, the same numbers Reports shows for "This year".
 */

const DAY = 86_400_000;
const time = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const daysBetween = (from: string, to: string) => Math.round((time(to) - time(from)) / DAY) + 1;

/** From this month on, "Looking ahead" plans next year instead of the rest of this one. */
export const NEXT_YEAR_FROM_MONTH = 10;
/** A category change smaller than this (cents) isn't worth a line. */
export const CATEGORY_CHANGE_MIN_CENTS = 20_000;

/** The same month and day last year (Feb 29 becomes Feb 28). */
export function sameDayLastYear(today: string): string {
  const year = Number(today.slice(0, 4)) - 1;
  const md = today.slice(5);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${year}-${md === '02-29' && !leap ? '02-28' : md}`;
}

export type CategoryYear = { name: string; cents: number; lastCents: number; changeCents: number };

export type YearReview = {
  year: number;
  from: string;
  to: string;
  lastFrom: string;
  lastTo: string;
  daysElapsed: number;
  daysInYear: number;
  thisYear: ReportSummary;
  /** The same days last year. */
  lastYear: ReportSummary;
  /** All of last year. */
  lastFullYear: ReportSummary;
  /** False when Tally has little or no data for last year, so comparisons are left out. */
  hasLastYear: boolean;
  /** Spending categories this year, biggest first, each with the same days last year. */
  categories: CategoryYear[];
};

export function yearReview(rows: ReportTxn[], today: string, nameOf: (categoryId: number | null) => string): YearReview {
  const year = Number(today.slice(0, 4));
  const from = `${year}-01-01`;
  const lastFrom = `${year - 1}-01-01`;
  const lastTo = sameDayLastYear(today);
  const lastEnd = `${year - 1}-12-31`;
  const thisRows = rows.filter((r) => r.date >= from && r.date <= today);
  const lastRows = rows.filter((r) => r.date >= lastFrom && r.date <= lastTo);
  const lastFullRows = rows.filter((r) => r.date >= lastFrom && r.date <= lastEnd);
  const lastFullYear = summarizeReport(lastFullRows);
  // Comparisons need last year's data to start near January, not just the last few weeks of it.
  const hasLastYear = lastRows.length > 0 && lastFullYear.first !== null && lastFullYear.first <= `${year - 1}-01-31`;

  const byCategory = (list: ReportTxn[]) => {
    const m = new Map<number | null, number>();
    for (const r of list) if (r.kind === 'expense') m.set(r.categoryId, (m.get(r.categoryId) ?? 0) + r.cents);
    return m;
  };
  const now = byCategory(thisRows);
  const before = byCategory(lastRows);
  const ids = new Set([...now.keys(), ...before.keys()]);
  const categories = [...ids]
    .map((id) => {
      const cents = now.get(id) ?? 0;
      const lastCents = hasLastYear ? (before.get(id) ?? 0) : 0;
      return { name: nameOf(id), cents, lastCents, changeCents: cents - lastCents };
    })
    .filter((c) => c.cents > 0 || c.lastCents > 0)
    .sort((a, b) => b.cents - a.cents);

  return {
    year,
    from,
    to: today,
    lastFrom,
    lastTo,
    daysElapsed: daysBetween(from, today),
    daysInYear: daysBetween(from, `${year}-12-31`),
    thisYear: summarizeReport(thisRows),
    lastYear: summarizeReport(lastRows),
    lastFullYear,
    hasLastYear,
    categories,
  };
}

/** Percent change from `was` to `now`, or null when there is nothing to compare with. */
export const changePercent = (now: number, was: number): number | null => (was > 0 ? ((now - was) / was) * 100 : null);

export type YearProjection = {
  /** How the projection was made, in words. */
  basis: 'last-year' | 'pace';
  spendingCents: number;
  incomeCents: number;
  netCents: number;
};

/**
 * Where the year is likely to end. With last year's data: this year so far plus the rest of last
 * year, scaled by how this year compares so far (seasonal bills land where they did). Without it:
 * this year's daily pace carried to December 31.
 */
export function projectYear(r: YearReview): YearProjection {
  const restOf = (now: number, sameDays: number, full: number) => {
    if (r.hasLastYear && sameDays > 0) {
      const ratio = Math.min(2, Math.max(0.5, now / sameDays));
      return now + Math.round((full - sameDays) * ratio);
    }
    return Math.round((now * r.daysInYear) / Math.max(1, r.daysElapsed));
  };
  const spendingCents = restOf(r.thisYear.spending, r.lastYear.spending, r.lastFullYear.spending);
  const incomeCents = restOf(r.thisYear.income, r.lastYear.income, r.lastFullYear.income);
  return { basis: r.hasLastYear ? 'last-year' : 'pace', spendingCents, incomeCents, netCents: incomeCents - spendingCents };
}

const usd = (cents: number) => `$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;
const pctText = (n: number) => `${n > 0 ? '+' : ''}${Math.round(n)}%`;

export type YearOutlook = {
  /** 'rest' looks at the rest of this year; 'next' plans next year. */
  mode: 'rest' | 'next';
  title: string;
  projection: YearProjection;
  items: WatchItem[];
};

/**
 * Predictions and suggestions for "Looking ahead": where the year is heading, categories that grew
 * most against last year, the savings rate, and a monthly figure to aim for. Plain rules on your own
 * numbers, not financial advice.
 */
export function yearOutlook(r: YearReview): YearOutlook {
  const month = Number(r.to.slice(5, 7));
  const mode = month >= NEXT_YEAR_FROM_MONTH ? 'next' : 'rest';
  const projection = projectYear(r);
  const items: WatchItem[] = [];
  const t = r.thisYear;
  const l = r.lastYear;

  items.push({
    tone: projection.netCents >= 0 ? 'good' : 'warn',
    title: `${r.year} is on track for about ${usd(projection.spendingCents)} spent`,
    detail:
      `and ${usd(projection.incomeCents)} coming in, which would ${projection.netCents >= 0 ? `leave about ${usd(projection.netCents)} saved` : `use about ${usd(projection.netCents)} more than came in`}. ` +
      (projection.basis === 'last-year' ? 'Based on this year so far and how the rest of last year went.' : 'Based on this year’s pace so far.'),
    href: '/forecast',
  });

  if (r.hasLastYear) {
    const spendChange = changePercent(t.spending, l.spending);
    if (spendChange !== null && Math.abs(spendChange) >= 10) {
      items.push({
        tone: spendChange > 0 ? 'warn' : 'good',
        title: `Spending is ${pctText(spendChange)} on the same days last year`,
        detail: `${usd(t.spending)} so far in ${r.year} against ${usd(l.spending)} by this date in ${r.year - 1}.`,
        href: '/reports',
      });
    }
    if (t.savingsRate !== null && l.savingsRate !== null) {
      const points = Math.round((t.savingsRate - l.savingsRate) * 100);
      if (Math.abs(points) >= 5) {
        items.push({
          tone: points > 0 ? 'good' : 'warn',
          title: `You’re keeping ${Math.round(t.savingsRate * 100)}% of what comes in`,
          detail: `${points > 0 ? 'Up' : 'Down'} ${Math.abs(points)} points from ${Math.round(l.savingsRate * 100)}% at this point last year.`,
        });
      }
    }
    const risers = r.categories
      .filter((c) => c.name !== 'No category' && c.changeCents >= CATEGORY_CHANGE_MIN_CENTS)
      .sort((a, b) => b.changeCents - a.changeCents)
      .slice(0, 2);
    for (const c of risers) {
      const change = changePercent(c.cents, c.lastCents);
      items.push({
        tone: 'warn',
        title: `${c.name} is up ${usd(c.changeCents)}${change !== null ? ` (${pctText(change)})` : ''}`,
        detail:
          c.lastCents === 0
            ? `New this year: nothing here by this date in ${r.year - 1}. If it was a one-off, it won’t repeat; if not, give it a monthly limit.`
            : mode === 'next'
            ? `Worth a monthly limit for ${r.year + 1}: about ${usd(Math.round(c.lastCents / Math.max(1, r.daysElapsed / 30.4)))} a month would bring it back to last year.`
            : `${usd(c.cents)} so far against ${usd(c.lastCents)} by this date last year. Trimming it for the rest of the year makes the biggest difference.`,
        href: '/cash-flow',
      });
    }
  }

  const monthsLeft = 12 - month + (1 - Number(r.to.slice(8, 10)) / 31);
  if (mode === 'rest' && r.hasLastYear && projection.spendingCents > r.lastFullYear.spending && monthsLeft >= 1) {
    const room = r.lastFullYear.spending - t.spending;
    items.push({
      tone: 'info',
      title: room > 0 ? `To match last year, keep to about ${usd(room / monthsLeft)} a month` : `This year has already passed last year’s ${usd(r.lastFullYear.spending)}`,
      detail: room > 0 ? `${r.year - 1} ended at ${usd(r.lastFullYear.spending)} spent. That leaves ${usd(room)} for the rest of ${r.year}.` : 'Look at the categories above for the easiest place to slow down.',
    });
  }
  if (mode === 'next') {
    const perMonth = Math.round((projection.spendingCents / 12 / 100)) * 100;
    items.push({
      tone: 'info',
      title: `A starting budget for ${r.year + 1}: about ${usd(perMonth)} a month`,
      detail: `That matches how ${r.year} is ending. Spending 5% less would free up about ${usd(Math.round(projection.spendingCents * 0.05))} over the year.`,
      href: '/forecast',
    });
  }

  return { mode, title: mode === 'next' ? `Looking ahead to ${r.year + 1}` : `The rest of ${r.year}`, projection, items };
}

/** Lines for the AI briefing prompt: totals and category names only. */
export function yearPromptLines(r: YearReview, o: YearOutlook, investmentsYtdPercent: number | null): string[] {
  const d = (c: number) => `$${Math.round(c / 100)}`;
  const lines = [
    `## This year (${r.from} to ${r.to})`,
    `Spent ${d(r.thisYear.spending)}, income ${d(r.thisYear.income)}, kept ${r.thisYear.savingsRate === null ? 'n/a' : `${Math.round(r.thisYear.savingsRate * 100)}%`}.`,
  ];
  if (r.hasLastYear) {
    lines.push(`Same days last year: spent ${d(r.lastYear.spending)}, income ${d(r.lastYear.income)}. All of last year: spent ${d(r.lastFullYear.spending)}.`);
    for (const c of r.categories.slice(0, 6)) lines.push(`- ${c.name}: ${d(c.cents)} (same days last year ${d(c.lastCents)})`);
  }
  if (investmentsYtdPercent !== null) lines.push(`Investments since Jan 1 (today's shares): ${investmentsYtdPercent.toFixed(1)}%.`);
  lines.push(`Projection for ${r.year}: spend ${d(o.projection.spendingCents)}, income ${d(o.projection.incomeCents)}.`);
  return lines;
}
