export type Period = { from: string; to: string; label: string; key: string };

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function monthPeriod(ym: string): Period {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return {
    key: ym,
    from: `${ym}-01`,
    to: `${ym}-${pad(lastDay(y, m))}`,
    label: new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(Date.UTC(y, m - 1, 1)),
    ),
  };
}

export function yearPeriod(year: number): Period {
  return { key: String(year), from: `${year}-01-01`, to: `${year}-12-31`, label: String(year) };
}

export function shiftMonth(ym: string, by: number): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** The 12 months ending with `ym`. */
export function trailingMonths(ym: string, count = 12): string[] {
  return Array.from({ length: count }, (_, i) => shiftMonth(ym, i - count + 1));
}

/** Years a period may be in; anything outside is a typo, and dates outside it break database queries. */
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;

/** "2026-12" is a month; "2026-13", "2026-1" and "12-2026" are not. */
export function isMonthKey(text: string | null | undefined): text is string {
  if (!text || !/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return false;
  const year = Number(text.slice(0, 4));
  return year >= MIN_YEAR && year <= MAX_YEAR;
}

/** "2026-02-28" is a day; "2026-02-30" and "2026-13-01" are not. */
export function isIsoDay(text: string | null | undefined): text is string {
  if (!text || !ISO_DAY.test(text) || !isMonthKey(text.slice(0, 7))) return false;
  const [y, m, d] = text.split('-').map(Number) as [number, number, number];
  return d >= 1 && d <= lastDay(y, m);
}

/** "2026" is a year Tally can show; "26", "abc" and "99999" are not. */
export function isYearKey(text: string | null | undefined): text is string {
  if (!text || !/^\d{4}$/.test(text)) return false;
  const year = Number(text);
  return year >= MIN_YEAR && year <= MAX_YEAR;
}

/**
 * The period a Cash flow page is showing: ?m=YYYY-MM for a month, ?y=YYYY for a year.
 * A month or year that can't be read falls back to this month (or year), with `note` saying so,
 * instead of crashing the page (`?m=2026-13` used to make an impossible date for the database).
 */
export function periodFromParams(params: { m?: string; y?: string }, thisMonth: string) {
  const notes: string[] = [];
  const yearMode = Boolean(params.y);
  const month = isMonthKey(params.m) ? params.m : thisMonth;
  if (params.m && !yearMode && month !== params.m) notes.push(`Unknown month “${params.m.slice(0, 20)}”; showing ${monthPeriod(month).label}.`);
  const askedYear = params.y ?? '';
  const year = isYearKey(askedYear) ? Number(askedYear) : Number(thisMonth.slice(0, 4));
  if (askedYear && year !== Number(askedYear)) notes.push(`Unknown year “${askedYear.slice(0, 20)}”; showing ${year}.`);
  return { yearMode, month, year, period: yearMode ? yearPeriod(year) : monthPeriod(month), note: notes.join(' ') || null };
}

/** The query string that keeps the same period, e.g. "m=2026-11" or "y=2026". */
export const periodQuery = (p: { yearMode: boolean; month: string; year: number }) =>
  p.yearMode ? `y=${p.year}` : `m=${p.month}`;

/**
 * Time-period filter on the Transactions page (?period=…, or ?from=&to= for a custom range).
 * All ranges are inclusive and are worked out from `today` in the household time zone:
 * - last-3: today and the 2 days before.
 * - last-7: today and the 6 days before.
 * - last-week: the previous calendar week, Monday to Sunday (never includes this week).
 * - last-month: the previous calendar month, 1st to last day (never includes this month).
 */
export const RANGE_PRESETS = [
  { key: 'last-3', label: 'Last 3 days' },
  { key: 'last-7', label: 'Last 7 days' },
  { key: 'last-week', label: 'Last week' },
  { key: 'last-month', label: 'Last month' },
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number]['key'];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(iso: string, by: number): string {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + by);
  return toIso(d);
}

export function presetRange(preset: RangePreset, today: string): { from: string; to: string } {
  switch (preset) {
    case 'last-3':
      return { from: addDays(today, -2), to: today };
    case 'last-7':
      return { from: addDays(today, -6), to: today };
    case 'last-week': {
      const sinceMonday = (toDate(today).getUTCDay() + 6) % 7; // Monday = 0 … Sunday = 6
      const thisMonday = addDays(today, -sinceMonday);
      return { from: addDays(thisMonday, -7), to: addDays(thisMonday, -1) };
    }
    case 'last-month': {
      const { from, to } = monthPeriod(shiftMonth(today.slice(0, 7), -1));
      return { from, to };
    }
  }
}

export type DateRange = { from: string; to: string; preset: RangePreset | 'custom' };

/** The range the Transactions page should show, or null for all time. A preset wins over from/to. */
export function rangeFromParams(params: { period?: string; from?: string; to?: string }, today: string): DateRange | null {
  const preset = RANGE_PRESETS.find((p) => p.key === params.period)?.key;
  if (preset) return { ...presetRange(preset, today), preset };
  let from = isIsoDay(params.from) ? params.from : '';
  let to = isIsoDay(params.to) ? params.to : '';
  if (!from && !to) return null;
  if (from && to && from > to) [from, to] = [to, from];
  return { from, to, preset: 'custom' };
}
