import { signedMoney, shortDate } from './format';
import { addDays } from './periods';

/**
 * Why net worth moved (bug #40): the change since a day, account by account. It works from the same
 * balances as net worth itself (`balance_history` for the start, each account's balance now for the
 * end), so the lines add up exactly to the total, and the total ends at the number Home shows.
 */

export type BalancePoint = { accountId: number; date: string; balanceCents: number };
type Account = { id: number; hidden: boolean; balanceCents: number };

export type AccountChange = {
  accountId: number;
  startCents: number;
  endCents: number;
  /** Signed effect on net worth: a debt that grew is negative. */
  changeCents: number;
  /** The first recorded day, when the account had no balance yet at the start: all of it counts as change. */
  addedOn: string | null;
  /** The recorded day with the biggest single move, and that move (from the balance recorded before it). */
  biggest: { date: string; cents: number };
};

export type NetWorthChange = {
  /** The day compared with: the one asked for, or the first recorded day when that's later. */
  from: string;
  startCents: number;
  endCents: number;
  changeCents: number;
  /** Accounts that moved, biggest effect first. */
  accounts: AccountChange[];
};

/** Null when nothing was recorded before today, so there's nothing to compare with. */
export function netWorthChangeOf(accounts: Account[], history: BalancePoint[], since: string, today: string): NetWorthChange | null {
  const visible = accounts.filter((a) => !a.hidden);
  const byAccount = new Map<number, BalancePoint[]>(visible.map((a) => [a.id, []]));
  for (const p of history) if (p.date <= today) byAccount.get(p.accountId)?.push(p);
  let first: string | null = null;
  for (const points of byAccount.values()) {
    points.sort((a, b) => (a.date < b.date ? -1 : 1));
    if (points[0] && (first === null || points[0].date < first)) first = points[0].date;
  }
  if (first === null || first >= today) return null;
  const from = since > first ? since : first;

  let startCents = 0;
  let endCents = 0;
  const changes: AccountChange[] = [];
  for (const a of visible) {
    const points = byAccount.get(a.id)!;
    const base = points.filter((p) => p.date <= from).at(-1);
    const start = base?.balanceCents ?? 0;
    startCents += start;
    endCents += a.balanceCents;
    if (a.balanceCents === start) continue;
    // Walk to the balance now; the last step is today's when it isn't recorded in the history.
    const steps = points.filter((p) => p.date > from);
    if (steps.at(-1)?.balanceCents !== a.balanceCents) steps.push({ accountId: a.id, date: today, balanceCents: a.balanceCents });
    let before = start;
    let biggest = { date: today, cents: 0 };
    for (const p of steps) {
      const cents = p.balanceCents - before;
      if (Math.abs(cents) > Math.abs(biggest.cents)) biggest = { date: p.date, cents };
      before = p.balanceCents;
    }
    changes.push({
      accountId: a.id,
      startCents: start,
      endCents: a.balanceCents,
      changeCents: a.balanceCents - start,
      addedOn: base ? null : steps[0]!.date,
      biggest,
    });
  }
  changes.sort((a, b) => Math.abs(b.changeCents) - Math.abs(a.changeCents) || a.accountId - b.accountId);
  return { from, startCents, endCents, changeCents: endCents - startCents, accounts: changes };
}

export const CHANGE_RANGES = [
  { key: '7', label: '7 days', days: 7 },
  { key: '30', label: '30 days', days: 30 },
  { key: '90', label: '90 days', days: 90 },
  { key: '365', label: '1 year', days: 365 },
] as const;
export const DEFAULT_CHANGE_DAYS = 30;

/** The days to look back from a link's `?change=`; anything else is 30. */
export const changeDays = (value: string | undefined): number => CHANGE_RANGES.find((r) => r.key === value)?.days ?? DEFAULT_CHANGE_DAYS;
export const changeSince = (today: string, days: number = DEFAULT_CHANGE_DAYS): string => addDays(today, -days);

/** "-$100,000 since Nov 24", or "No change since Nov 24". */
export const changeLine = (c: Pick<NetWorthChange, 'changeCents' | 'from'>): string =>
  `${c.changeCents === 0 ? 'No change' : signedMoney(c.changeCents, { hero: true })} since ${shortDate(c.from)}`;
