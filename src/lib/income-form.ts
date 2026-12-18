import type { IncomeFrequency } from '@/db/schema';
import { toCents } from './manual-entry';

/** What the recurring income form sends to the server. `endDate` null = never expires. */
export type IncomeFormInput = {
  name: string;
  amountCents: number;
  frequency: IncomeFrequency;
  startDate: string;
  endDate: string | null;
  categoryId: number | null;
};

/** The form as typed. `endDate` is whatever is in the date box, even while "Never expires" is picked. */
export type IncomeFormFields = {
  name: string;
  amount: string;
  frequency: IncomeFrequency;
  startDate: string;
  expires: boolean;
  endDate: string;
  categoryId: string;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const END_BEFORE_START = 'The end date must be on or after the first deposit';

/**
 * Checks an end date against the first deposit. Null (never expires) is always fine, so a date left
 * in the box after switching to "Never expires" can't block Save (QA 2026-12-17).
 */
export function endDateError(startDate: string, endDate: string | null): string | null {
  if (endDate === null) return null;
  if (!ISO.test(endDate)) return 'Pick the end date, or choose Never expires';
  return endDate < startDate ? END_BEFORE_START : null;
}

/** Reads the form: the input to save, or the first thing to fix. Used by the form; the server checks the same rule with `endDateError`. */
export function readIncomeForm(f: IncomeFormFields): { ok: true; input: IncomeFormInput } | { ok: false; error: string } {
  const amountCents = toCents(f.amount);
  if (!f.name.trim()) return { ok: false, error: 'Give it a name, such as My paycheck' };
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'Enter the amount of each deposit' };
  if (!ISO.test(f.startDate)) return { ok: false, error: 'Pick the date of the first deposit' };
  // "Never expires" ignores whatever is still in the end date box.
  const endDate = f.expires ? f.endDate.trim() : null;
  if (endDate === '') return { ok: false, error: 'Pick the end date, or choose Never expires' };
  const endError = endDateError(f.startDate, endDate);
  if (endError) return { ok: false, error: endError };
  return {
    ok: true,
    input: {
      name: f.name,
      amountCents,
      frequency: f.frequency,
      startDate: f.startDate,
      endDate,
      categoryId: f.categoryId ? Number(f.categoryId) : null,
    },
  };
}

/** What the list's "Ends" box should do with what's in it. */
export type EndDateStep = { kind: 'wait' } | { kind: 'none' } | { kind: 'save'; endDate: string | null } | { kind: 'error'; error: string };

/** A whole date, not one the browser reports halfway through typing the year ("0202-01-15"). */
const finished = (iso: string) => ISO.test(iso) && Number(iso.slice(0, 4)) >= 1900 && Number(iso.slice(0, 4)) < 2200;

/**
 * The "Ends" box on each income row (QA 2026-12-18: clearing it, or a date typed halfway, left
 * "Enter a valid end date" up for good). While typing (`done` false) it saves only a whole, valid
 * date and never shows an error; when the box is left (`done` true) an empty box means Never
 * expires and only then is an unfinished or too-early date an error.
 */
export function endDateStep(draft: string, saved: string | null, startDate: string, done: boolean): EndDateStep {
  const value = draft.trim();
  if (value === '') return done ? (saved === null ? { kind: 'none' } : { kind: 'save', endDate: null }) : { kind: 'wait' };
  if (!finished(value)) return done ? { kind: 'error', error: 'Pick the end date, or clear it for Never expires' } : { kind: 'wait' };
  if (value === saved) return { kind: 'none' };
  const error = endDateError(startDate, value);
  if (error) return done ? { kind: 'error', error } : { kind: 'wait' };
  return { kind: 'save', endDate: value };
}
