import { seriesName } from './predictions';

/**
 * Helpers for picking a category (Review queue and a transaction's sheet, QA 2026-12-17 #25).
 * Pure, so they are easy to test.
 */

type Kind = 'income' | 'expense' | 'transfer' | 'group';

/**
 * Whether a category of this kind is the usual pick for money going this way: income for money in,
 * spending for money out, transfers either way. The others stay one tap away (a refund is money in
 * filed under the spending it gave back).
 */
export function fitsSign(kind: Kind, amountCents: number): boolean {
  if (kind === 'transfer') return true;
  if (kind === 'group') return false;
  return amountCents > 0 ? kind === 'income' : kind === 'expense';
}

type Named = { id: number; name: string; kind: Kind; parentId: number | null };

/**
 * What each category chip says. A type inside a business property shares its name with the same
 * type in other properties ("Rent" under each), so a name used more than once gets its property's
 * name too: "Rent · Maple St".
 */
export function chipLabels(categories: Named[]): Map<number, string> {
  const choices = categories.filter((c) => c.kind !== 'group');
  const count = new Map<string, number>();
  for (const c of choices) count.set(c.name.trim().toLowerCase(), (count.get(c.name.trim().toLowerCase()) ?? 0) + 1);
  const byId = new Map(categories.map((c) => [c.id, c]));
  return new Map(
    choices.map((c) => {
      const parent = c.parentId === null ? undefined : byId.get(c.parentId);
      const repeated = (count.get(c.name.trim().toLowerCase()) ?? 0) > 1;
      return [c.id, repeated && parent ? `${c.name} · ${parent.name}` : c.name];
    }),
  );
}

export type FiledRow = { merchant: string | null; name: string; amountCents: number; categoryId: number };

/**
 * The category you used most often before for the same merchant, money going the same way, among
 * categories that still exist and fit; ties go to the most recent (rows newest first). Null when
 * there's no history.
 */
export function suggestFromHistory(
  row: { merchant: string | null; name: string; amountCents: number },
  history: FiledRow[],
  kindOf: Map<number, Kind>,
): number | null {
  const key = seriesName(row);
  if (!key) return null;
  const counts = new Map<number, { n: number; first: number }>();
  history.forEach((h, i) => {
    if (h.amountCents > 0 !== row.amountCents > 0 || seriesName(h) !== key) return;
    const kind = kindOf.get(h.categoryId);
    if (!kind || kind === 'group') return;
    const c = counts.get(h.categoryId) ?? { n: 0, first: i };
    counts.set(h.categoryId, { n: c.n + 1, first: c.first });
  });
  let best: [number, { n: number; first: number }] | null = null;
  for (const entry of counts) if (!best || entry[1].n > best[1].n || (entry[1].n === best[1].n && entry[1].first < best[1].first)) best = entry;
  return best?.[0] ?? null;
}

/** What the Review queue says once the only ones left are ones you skipped. */
export function skippedNote(skipped: number): { title: string; body: string } {
  if (skipped === 0) return { title: 'All caught up', body: 'Every transaction has a category.' };
  return {
    title: 'Nothing else to review right now',
    body: `${skipped} skipped transaction${skipped === 1 ? ' is' : 's are'} still waiting for a category.`,
  };
}
