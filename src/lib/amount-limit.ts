/**
 * The largest amount Tally takes when someone types money in by hand: $100,000,000.00. A slipped
 * key ("$999,999,999,999") is refused in plain words instead of sitting in Cash flow and Net worth.
 * One definition for the forms, the server actions and Ask Tally. Below it, the forms' own "Save
 * $150,000.00?" check still asks first for unusually large amounts (`LARGE_ENTRY_CENTS`).
 */
export const MAX_AMOUNT_CENTS = 100_000_000_00;

/** What the form and the server say for an amount over the limit. */
export const AMOUNT_TOO_BIG = 'Amount must be $100,000,000 or less.';

/** True when a hand-typed amount (either sign) is over the limit. */
export const amountTooBig = (cents: number) => Math.abs(cents) > MAX_AMOUNT_CENTS;

/**
 * The one question every form asks before saving an unusually large amount (`LARGE_ENTRY_CENTS` and
 * up): Add, Edit and Upcoming's Add word it the same for $100,000.00 and $100,001.00 (QA 2026-12-18:
 * two wordings, "large expense" on one form and another on the next).
 */
export function largeAmountQuestion(cents: number, money: (cents: number) => string) {
  const amount = money(Math.abs(cents));
  return { title: `Save ${amount}?`, body: 'That’s a large amount. Check it before saving.', confirmLabel: `Save ${amount}` };
}

/** A message shown as a sentence: one closing stop, never "..or less.." (QA 2026-12-18, Ask Tally's card). */
export const asSentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
