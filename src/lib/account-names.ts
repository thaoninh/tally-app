/**
 * How an account is named in pickers and lists, so two accounts can always be told apart (QA
 * finding 14): banks send names like "CREDIT CARD" for several cards. One helper, used by the
 * Transactions account filter, Reports, Holdings, Performance and Accounts.
 */

export type NamedAccount = {
  id: number;
  name: string;
  institutionName: string | null;
  mask: string | null;
  type?: string;
};

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/**
 * The two halves of accountDisplayName: the name, and "Chase ••1234" (empty when there's neither).
 * A narrow row can shorten the name and keep the bank and last 4, the part that tells cards apart.
 */
export function accountNameParts(a: Omit<NamedAccount, 'id'>): { name: string; tail: string; bank: string | null } {
  const bank = a.institutionName?.trim();
  const showBank = bank && !norm(a.name).includes(norm(bank)) ? bank : null;
  const tail = [showBank, a.mask ? `••${a.mask}` : null].filter(Boolean).join(' ');
  return { name: a.name, tail, bank: showBank };
}

/** "CREDIT CARD · Chase ••1234"; the bank is left out when the name already says it. */
export function accountDisplayName(a: Omit<NamedAccount, 'id'>): string {
  const { name, tail } = accountNameParts(a);
  return tail ? `${name} · ${tail}` : name;
}

/**
 * Accounts that look like the same account twice: the same bank, last 4 and type (or, with no last
 * 4, the same bank, name and type). Usually a bank connected twice. Each group lists every account
 * in it; a group stays flagged while any of its accounts hasn't been marked "Not a duplicate"
 * (`dismissed`), so a third copy turning up later is flagged again. Pass only shown accounts:
 * hiding the copy you don't use is how a real duplicate is resolved.
 */
export function duplicateGroups(accounts: NamedAccount[], dismissed: ReadonlySet<number> = new Set()): number[][] {
  const groups = new Map<string, number[]>();
  for (const a of accounts) {
    const key = [norm(a.institutionName), a.type ?? '', a.mask ? `#${a.mask}` : `n:${norm(a.name)}`].join('|');
    groups.set(key, [...(groups.get(key) ?? []), a.id]);
  }
  return [...groups.values()].filter((ids) => ids.length > 1 && ids.some((id) => !dismissed.has(id)));
}

/** Every account in a flagged group (see duplicateGroups). */
export function probableDuplicates(accounts: NamedAccount[], dismissed: ReadonlySet<number> = new Set()): Set<number> {
  return new Set(duplicateGroups(accounts, dismissed).flat());
}

/** The group `id` is flagged in, or null: what "Not a duplicate" marks. */
export function duplicateGroupOf(accounts: NamedAccount[], id: number, dismissed: ReadonlySet<number> = new Set()): number[] | null {
  return duplicateGroups(accounts, dismissed).find((ids) => ids.includes(id)) ?? null;
}

/** Labels for a picker: same as accountDisplayName, plus "(2)", "(3)" when two would still read the same. */
export function pickerLabels(accounts: NamedAccount[]): Map<number, string> {
  const seen = new Map<string, number>();
  const out = new Map<number, string>();
  for (const a of accounts) {
    const label = accountDisplayName(a);
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    out.set(a.id, n === 1 ? label : `${label} (${n})`);
  }
  return out;
}

export const DEAD_AFTER_DAYS = 90;

/**
 * Accounts that look closed: shown, a zero balance, and no transaction in the last `days` days
 * (or none at all). Hiding them is the household's choice; this only suggests.
 */
export function deadAccounts<T extends { id: number; balanceCents: number; hidden: boolean }>(
  accounts: T[],
  lastActivity: Map<number, string>,
  today: string,
  days = DEAD_AFTER_DAYS,
): T[] {
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  return accounts.filter((a) => !a.hidden && a.balanceCents === 0 && (lastActivity.get(a.id) ?? '') < cutoff);
}

/** What hiding an account does, for captions and button titles. */
export const HIDDEN_EFFECT = 'Hidden accounts are left out of every total, Cash flow and net worth. Show one again any time.';
