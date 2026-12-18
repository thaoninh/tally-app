import { accountDisplayName } from '@/lib/account-names';
import { AMOUNT_TOO_BIG, amountTooBig } from '@/lib/amount-limit';
import { categoryLabel } from '@/lib/categories';
import { AREA_LABELS } from '@/lib/format';
import type { CategoryRow } from '@/server/data';
import type { ManualEntryAccount } from '@/server/manual-transactions';

type Kind = 'income' | 'expense';

/**
 * "Added by Alex on Dec 3, 2026": who typed in a transaction by hand and when (bug #22). The
 * first name only, to fit on a phone; the date in the viewer's time zone. Entries saved before
 * Tally recorded who added them just say "Added by hand on …".
 */
export function addedByLine(addedBy: string | null | undefined, createdAt: Date | string, timeZone?: string): string {
  const when = new Date(createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(timeZone && { timeZone }) });
  const first = addedBy?.trim().split(/\s+/)[0];
  return `${first ? `Added by ${first}` : 'Added by hand'} on ${when}`;
}

/** Hand-entered rows go in their own "you entered" card on Cash flow's drill-down, apart from bank rows. */
export function splitEntered<T extends { source: string }>(rows: T[]): { entered: T[]; others: T[] } {
  return { entered: rows.filter((r) => r.source === 'manual'), others: rows.filter((r) => r.source !== 'manual') };
}

/**
 * "4,250.00" or "$4250" → 425000 cents; null when it isn't a number. Worked out from the typed
 * digits, never through floating point, and rounded half up to the cent: "1.005" → 101 ($1.01),
 * where `Math.round(1.005 * 100)` would give 100.
 */
export function toCents(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  const m = /^(\d*)(?:\.(\d*))?$/.exec(clean);
  if (!m || (!m[1] && !m[2])) return null;
  const whole = (m[1] || '0').replace(/^0+(?=\d)/, '');
  // Past about 90 trillion dollars the cents would no longer be exact.
  if (whole.length > 13) return null;
  const fraction = (m[2] ?? '').padEnd(3, '0');
  const cents = Number(whole) * 100 + Number(fraction.slice(0, 2));
  return Number(fraction[2]) >= 5 ? cents + 1 : cents;
}

/** True when the typed amount has more than two decimals, so what's saved differs from what was typed. */
export function roundsAmount(text: string): boolean {
  const m = /\.(\d*)$/.exec(text.replace(/[$,\s]/g, ''));
  return Boolean(m && /[1-9]/.test(m[1]!.slice(2)));
}

/**
 * Why a typed amount can't be saved, or null when it can: nothing or not a number → "Enter the
 * amount"; over $100,000,000 (`MAX_AMOUNT_CENTS`) → refused outright, with no "Save anyway"; a long
 * run of digits too big to read exactly is over the limit too. Shared by the form and its tests;
 * the server checks the same limit.
 */
export function entryAmountProblem(text: string): string | null {
  const cents = toCents(text);
  if (cents === null) return /^\d{14,}(?:\.\d*)?$/.test(text.replace(/[$,\s]/g, '')) ? AMOUNT_TOO_BIG : 'Enter the amount';
  if (cents <= 0) return 'Enter the amount';
  return amountTooBig(cents) ? AMOUNT_TOO_BIG : null;
}

/** From this amount up (and up to `MAX_AMOUNT_CENTS`), the form asks "Save $150,000.00?" before saving (a typo guard). */
export const LARGE_ENTRY_CENTS = 100_000_00;
/** How far ahead a hand-entered transaction may be dated. */
export const MAX_FUTURE_DAYS = 366;

const DAY = 86_400_000;
const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/**
 * Why a hand-entered date can't be saved, or null when it's fine: a typo such as 2099 instead of
 * 2026 would otherwise sit in Cash flow and Forecast for decades. Shared by the form and the server.
 */
export function entryDateProblem(date: string, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return 'Pick a date';
  if (date < '1970-01-01') return 'That date is too far in the past. Check the year.';
  if (daysFrom(today, date) > MAX_FUTURE_DAYS) return 'That date is more than a year away. Check the year.';
  return null;
}

/** Whether the date is after today, for a "this date is in the future" note under the field. */
export const isFutureDate = (date: string, today: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date > today;

/** The categories a hand entry of this kind can go under, grouped by area for the menu. */
export function entryCategoryGroups(categories: CategoryRow[], kind: Kind) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const groups = new Map<string, { id: number; label: string }[]>();
  for (const c of categories) {
    if (c.kind !== kind) continue;
    const area = AREA_LABELS[c.area];
    groups.set(area, [...(groups.get(area) ?? []), { id: c.id, label: `${c.emoji} ${categoryLabel(c, byId)}` }]);
  }
  return [...groups.entries()].map(([area, options]) => ({ area, options: options.sort((a, b) => a.label.localeCompare(b.label)) }));
}

type EntryAccount = Pick<ManualEntryAccount, 'id' | 'name' | 'mask'> & Partial<Pick<ManualEntryAccount, 'lastIncomeAt' | 'lastExpenseAt'>>;

/** The by-hand Cash account (or the choice that creates it). */
export const isCashAccount = (a: Pick<ManualEntryAccount, 'name' | 'mask'>) => a.name.trim().toLowerCase() === 'cash' && !a.mask;

/**
 * The account the form starts on (QA 2026-12-18 B7): the one income (or spending) was last added
 * to by hand, else Cash. Never a bank account picked only for its type, so money typed in doesn't
 * land in a checking account nobody chose.
 */
export function defaultEntryAccount(accounts: EntryAccount[], kind: Kind): number | null {
  const when = (a: EntryAccount) => (kind === 'income' ? a.lastIncomeAt : a.lastExpenseAt) ?? '';
  const last = accounts.reduce<EntryAccount | undefined>((best, a) => (when(a) && when(a) > (best ? when(best) : '') ? a : best), undefined);
  const pick = last ?? accounts.find(isCashAccount);
  return (pick ?? accounts[0])?.id ?? null;
}

/** How an account reads in the form's picker: "Cash (entered by hand)", else name · bank ••last-4. */
export function entryAccountLabel(a: Pick<ManualEntryAccount, 'name' | 'mask' | 'institutionName'>): string {
  return isCashAccount(a) ? `${a.name} (entered by hand)` : accountDisplayName(a);
}

