import { money } from './format';

export const CADENCE = { weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month', quarterly: 'Every 3 months', yearly: 'Every year' };

export const upcomingHref = (key: string) => `/upcoming/${encodeURIComponent(key)}`;

/** "~$15.49", "+$2,400.00". */
export function amountText(p: { amountCents: number; approximate?: boolean }) {
  return `${p.approximate ? '~' : ''}${p.amountCents > 0 ? '+' : ''}${money(Math.abs(p.amountCents))}`;
}
