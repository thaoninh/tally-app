import type { IncomeFrequency } from '@/db/schema';

export const FREQUENCY_LABELS: Record<IncomeFrequency, string> = {
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  semimonthly: 'Twice a month (15th and last day)',
  monthly: 'Every month',
  quarterly: 'Every 3 months',
  yearly: 'Every year',
};

/** Deposits per year, to show a monthly average. */
export const PER_YEAR: Record<IncomeFrequency, number> = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12, quarterly: 4, yearly: 1 };

const DAY = 86_400_000;
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
const ymd = (year: number, month: number, day: number) => toIso(Date.UTC(year, month, Math.min(day, lastDay(year, month))));

export type IncomeSchedule = { frequency: IncomeFrequency; startDate: string; endDate: string | null };

/** Every deposit date from `from` to `to` (inclusive), starting at the first deposit and stopping after the end date. */
export function incomeDates(s: IncomeSchedule, from: string, to: string): string[] {
  const lo = from > s.startDate ? from : s.startDate;
  const hi = s.endDate && s.endDate < to ? s.endDate : to;
  if (hi < lo) return [];
  const out: string[] = [];
  const keep = (d: string) => d >= lo && d <= hi && d >= s.startDate && out.push(d);

  if (s.frequency === 'weekly' || s.frequency === 'biweekly') {
    const step = (s.frequency === 'weekly' ? 7 : 14) * DAY;
    const start = toTime(s.startDate);
    // Jump to the first deposit on or after `lo`.
    let t = start + Math.max(0, Math.ceil((toTime(lo) - start) / step)) * step;
    for (; t <= toTime(hi); t += step) keep(toIso(t));
    return out;
  }

  const [y0, m0] = [Number(lo.slice(0, 4)), Number(lo.slice(5, 7)) - 1];
  const [y1, m1] = [Number(hi.slice(0, 4)), Number(hi.slice(5, 7)) - 1];
  const startY = Number(s.startDate.slice(0, 4));
  const startM = Number(s.startDate.slice(5, 7)) - 1;
  const day = Number(s.startDate.slice(8, 10));
  const every = s.frequency === 'quarterly' ? 3 : s.frequency === 'yearly' ? 12 : 1;
  for (let i = y0 * 12 + m0; i <= y1 * 12 + m1; i++) {
    const [year, month] = [Math.floor(i / 12), i % 12];
    if (s.frequency === 'semimonthly') {
      keep(ymd(year, month, 15));
      keep(ymd(year, month, 31));
      continue;
    }
    if ((i - (startY * 12 + startM)) % every !== 0) continue;
    keep(ymd(year, month, day));
  }
  return out;
}
