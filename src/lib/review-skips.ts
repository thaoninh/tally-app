/**
 * Review's "Skip for now", remembered on this device for the rest of the household's day (polish
 * 2026-12-18): before, a skipped transaction came back as soon as the page reloaded. It still has no
 * category, so the Review badge keeps counting it; tomorrow it's back in the queue.
 *
 * Kept in localStorage as `{ "<YYYY-MM-DD>": [transaction ids] }`. Only today's day is ever kept, so
 * older days are pruned on every read and write. Pure (the storage text in, the storage text out) so
 * it's easy to test; `ReviewQueue` does the reading and writing.
 */

export const REVIEW_SKIPS_KEY = 'tally:review-skipped';

/** What the Review page says about skipping, next to the button and on the "nothing left" card. */
export const SKIP_RETURNS_NOTE = 'Skipped ones come back tomorrow.';

type Stored = Record<string, number[]>;

function parse(raw: string | null | undefined): Stored {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Stored) : {};
  } catch {
    return {};
  }
}

/** The ids skipped today; anything saved on another day (or unreadable) counts as nothing skipped. */
export function skippedToday(raw: string | null | undefined, today: string): number[] {
  const ids = parse(raw)[today];
  return Array.isArray(ids) ? [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))] : [];
}

/** The storage text with `id` skipped today, every other day dropped. */
export function withSkip(raw: string | null | undefined, today: string, id: number): string {
  const ids = skippedToday(raw, today);
  return JSON.stringify({ [today]: ids.includes(id) ? ids : [...ids, id] });
}

/**
 * The storage text keeping only today's skips that are still waiting in the queue (`waiting`): one
 * that got a category elsewhere needn't be remembered. Null when nothing is left to keep, so the key
 * can be removed.
 */
export function prunedSkips(raw: string | null | undefined, today: string, waiting?: readonly number[]): string | null {
  const keep = waiting ? new Set(waiting) : null;
  const ids = skippedToday(raw, today).filter((id) => !keep || keep.has(id));
  return ids.length ? JSON.stringify({ [today]: ids }) : null;
}
