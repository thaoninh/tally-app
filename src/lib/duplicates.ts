/**
 * Likely duplicate transactions: the same account, the same amount, dates no more than a day apart
 * and descriptions that read alike. Used both when you save one by hand (Tally asks before saving
 * a second copy) and for Transactions → Possible duplicates, so both agree on what counts.
 */

export type DuplicateCandidate = {
  id: number;
  accountId: number;
  date: string;
  amountCents: number;
  name: string;
  merchant: string | null;
};

/** How far apart (in days) two copies of one transaction can be dated. */
export const DUPLICATE_DAYS = 1;

const DAY = 86_400_000;
const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);

/** "Farmers Market #12" → ["farmers", "market"]: lower case, numbers and punctuation dropped. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .split(' ')
    .filter((w) => w.length > 1);
}

/** Whether two descriptions name the same thing: equal, one inside the other, or mostly the same words. */
export function similarDescription(a: string, b: string): boolean {
  const wa = words(a);
  const wb = words(b);
  if (wa.length === 0 || wb.length === 0) return a.trim().toLowerCase() === b.trim().toLowerCase();
  const ja = wa.join(' ');
  const jb = wb.join(' ');
  if (ja === jb) return true;
  const [short, long] = ja.length <= jb.length ? [ja, jb] : [jb, ja];
  if (short.length >= 3 && ` ${long} `.includes(` ${short} `)) return true;
  const sa = new Set(wa);
  const sb = new Set(wb);
  const shared = [...sa].filter((w) => sb.has(w)).length;
  return shared / Math.max(sa.size, sb.size) >= 0.6;
}

const describe = (r: Pick<DuplicateCandidate, 'name' | 'merchant'>) => r.merchant?.trim() || r.name;

/** Whether two transactions look like the same one entered twice. */
export function isLikelyDuplicate(a: Omit<DuplicateCandidate, 'id'>, b: Omit<DuplicateCandidate, 'id'>): boolean {
  if (a.accountId !== b.accountId || a.amountCents !== b.amountCents) return false;
  if (Math.abs(dayNumber(a.date) - dayNumber(b.date)) > DUPLICATE_DAYS) return false;
  return similarDescription(describe(a), describe(b)) || similarDescription(a.name, b.name);
}

/** Every pair of likely duplicates among the rows, each pair once with the lower id first. */
export function duplicatePairs<R extends DuplicateCandidate>(rows: R[]): [R, R][] {
  const groups = new Map<string, R[]>();
  for (const r of rows) {
    if (r.amountCents === 0) continue;
    const key = `${r.accountId}:${r.amountCents}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const pairs: [R, R][] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((x, y) => x.date.localeCompare(y.date) || x.id - y.id);
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i]!;
        const b = list[j]!;
        if (dayNumber(b.date) - dayNumber(a.date) > DUPLICATE_DAYS) break;
        if (isLikelyDuplicate(a, b)) pairs.push(a.id < b.id ? [a, b] : [b, a]);
      }
    }
  }
  return pairs.sort((p, q) => q[0].date.localeCompare(p[0].date) || p[0].id - q[0].id);
}

/** The ids of every transaction in a likely-duplicate pair, newest pair first. */
export function duplicateIds(rows: DuplicateCandidate[]): number[] {
  return [...new Set(duplicatePairs(rows).flat().map((r) => r.id))];
}
