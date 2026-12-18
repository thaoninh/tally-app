export type ToastTone = 'success' | 'error' | 'info';

/** At most this many toasts show at once; the oldest goes first. */
export const TOAST_LIMIT = 3;

type ToastLike = { tone: ToastTone; text: string; action?: { label: string } };

/**
 * The stack with one more toast. The same message (tone, words and button) already showing is
 * replaced instead of stacked, so saving twice in a row (two switches, a theme then another, the
 * Forecast plan twice) shows one "Saved" whose time starts again (polish 2026-12-18). Toasts are
 * otherwise kept in order, newest last.
 */
export function addToast<T extends ToastLike>(list: readonly T[], toast: T): T[] {
  const same = (t: T) => t.tone === toast.tone && t.text === toast.text && t.action?.label === toast.action?.label;
  return [...list.filter((t) => !same(t)), toast].slice(-TOAST_LIMIT);
}

/**
 * How long a toast stays, in ms; null = until it's closed. A success just confirms what the person
 * saw happen, so it goes quickly; one with an action (Undo) leaves time to tap it; an error stays
 * until closed, so it can't vanish before it's read (QA 2026-12-18).
 */
export function toastLifetime(tone: ToastTone, hasAction: boolean): number | null {
  if (tone === 'error') return null;
  if (hasAction) return 8000;
  return tone === 'success' ? 2500 : 4000;
}

/**
 * Where the toast stack sits. On a phone it's at the top, over the app's top bar: at the bottom it
 * covered the bottom menu, the More sheet and the Save/Add buttons people tap next. It starts where
 * the bar's content starts (the same `max(0.5rem, safe area)`), so a one-line toast stays within the
 * bar instead of covering the page's title and field labels (polish 2026-12-18). From md up the app
 * has neither the top bar nor the bottom menu (src/components/Shell.tsx), so it goes to the bottom,
 * away from the page header; before, tablet widths (md to lg) had it over the header too. The stack
 * is a popover in the top layer, which gives it `inset: 0`, so both top and bottom are set.
 */
export const TOAST_STACK_POSITION = 'top-[max(0.5rem,env(safe-area-inset-top))] bottom-auto md:top-auto md:bottom-6';

/**
 * Whether a toast closes with a tap anywhere on it instead of having its own × button: a success or
 * note with no button of its own (it goes by itself in a moment). Without the × the words have room
 * for a "Saved: …" line on one line on a phone, so it fits the top bar. Errors keep the × (they stay
 * until closed) and so does a toast with Undo, so Undo can't be hit by mistake.
 */
export const toastClosesOnTap = (tone: ToastTone, hasAction: boolean): boolean => tone !== 'error' && !hasAction;
