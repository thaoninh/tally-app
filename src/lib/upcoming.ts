import { money } from './format';

export const CADENCE = { once: 'Once', weekly: 'Every week', biweekly: 'Every 2 weeks', semimonthly: 'Twice a month', monthly: 'Every month', quarterly: 'Every 3 months', yearly: 'Every year' };

export const upcomingHref = (key: string) => `/upcoming/${encodeURIComponent(key)}`;

/** "~$15.49", "+$2,400.00". */
export function amountText(p: { amountCents: number; approximate?: boolean }) {
  return `${p.approximate ? '~' : ''}${p.amountCents > 0 ? '+' : ''}${money(Math.abs(p.amountCents))}`;
}

/**
 * Money going out and coming in across these predictions: the totals on Upcoming, Home and the
 * agent all come from here, so they agree.
 */
export function upcomingTotals(predictions: { amountCents: number }[]): { outCents: number; inCents: number } {
  let outCents = 0;
  let inCents = 0;
  for (const p of predictions) {
    if (p.amountCents < 0) outCents -= p.amountCents;
    else inCents += p.amountCents;
  }
  return { outCents, inCents };
}
