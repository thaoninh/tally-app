/**
 * What someone types before an action that can't be undone (removing a bank connection, deleting
 * every imported row). A short, plain name is used as is, so they read what they're removing; a long
 * or unusual one (hard to type on a phone) falls back to REMOVE.
 */
export const REMOVE_WORD = 'REMOVE';

const PLAIN = /^[\p{L}\p{N}][\p{L}\p{N} &.'-]*$/u;

export function typeToConfirmFor(name?: string | null): string {
  const text = (name ?? '').trim().replace(/\s+/g, ' ');
  if (text.length < 2 || text.length > 24 || !PLAIN.test(text)) return REMOVE_WORD;
  return text;
}

/** Typed confirmation ignores case and surrounding spaces ("chase" confirms "Chase"). */
export function typedMatches(typed: string, expected: string): boolean {
  return typed.trim().toLocaleLowerCase() === expected.trim().toLocaleLowerCase();
}
