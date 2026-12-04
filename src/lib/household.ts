/**
 * Who may sign in (Settings → Household). Two lists add up:
 * - ALLOWED_EMAILS: set in Vercel (Sam's Tally), or saved by Setup / Settings on an installer copy.
 * - EXTRA_EMAILS: people added on Settings → Household when ALLOWED_EMAILS comes from Vercel. The
 *   page can't change Vercel's list, so nobody on it can be locked out from the page.
 */

type Env = Record<string, string | undefined>;

export const splitEmails = (raw: string | undefined): string[] => [
  ...new Set(
    (raw ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  ),
];

export type Household = {
  /** From ALLOWED_EMAILS (or the local demo account when that's unset). */
  base: string[];
  /** Added on Settings → Household on top of Vercel's list. */
  added: string[];
  /** Everyone who may sign in. */
  all: string[];
};

export function householdFrom(env: Env, fallback = ''): Household {
  const base = splitEmails(env.ALLOWED_EMAILS ?? fallback);
  const added = splitEmails(env.EXTRA_EMAILS).filter((e) => !base.includes(e));
  return { base, added, all: [...base, ...added] };
}

/**
 * What Settings → Household saves. `entered` are the page's "others" (already checked as emails).
 * With Vercel's list in charge, only the extras are saved (and the person saving stays allowed);
 * otherwise the whole list is saved as ALLOWED_EMAILS, with the person saving first.
 */
export function householdChange(
  { me, entered, vercelList }: { me: string; entered: string[]; vercelList: string[] | null },
): { ALLOWED_EMAILS?: string; EXTRA_EMAILS: string } {
  const mine = me.toLowerCase();
  const others = [...new Set(entered.map((e) => e.toLowerCase()))].filter((e) => e !== mine);
  if (vercelList) {
    const extra = [...(vercelList.includes(mine) ? [] : [mine]), ...others.filter((e) => !vercelList.includes(e))];
    return { EXTRA_EMAILS: extra.join(',') };
  }
  return { ALLOWED_EMAILS: [mine, ...others].join(','), EXTRA_EMAILS: '' };
}
