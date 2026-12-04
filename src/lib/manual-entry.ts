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

/** "4,250.00" or "$4250" → 425000 cents; null when it isn't a number. */
export function toCents(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!clean || !/^\d*\.?\d*$/.test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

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

/** Income lands in a bank account first; spending is most often cash. */
export function defaultEntryAccount(accounts: ManualEntryAccount[], kind: Kind): number | null {
  const pick =
    kind === 'income'
      ? (accounts.find((a) => a.type === 'checking') ?? accounts.find((a) => a.type === 'savings'))
      : accounts.find((a) => a.name.toLowerCase() === 'cash' && !a.mask);
  return (pick ?? accounts[0])?.id ?? null;
}

