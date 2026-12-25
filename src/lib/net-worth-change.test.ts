import { describe, expect, it } from 'vitest';
import { changeDays, changeLine, changeSince, netWorthChangeOf } from './net-worth-change';

const today = '2026-12-24';
const since = changeSince(today);
const acct = (id: number, balanceCents: number, hidden = false) => ({ id, balanceCents, hidden });
const at = (accountId: number, date: string, balanceCents: number) => ({ accountId, date, balanceCents });

describe('what changed net worth (bug #40)', () => {
  it('names the account and the day behind a $100,000 drop, and adds up to the total', () => {
    const accounts = [acct(1, 5_000_00), acct(2, 200_100_00), acct(3, -1_200_00)];
    const c = netWorthChangeOf(
      accounts,
      // Out of order on purpose.
      [at(1, '2026-12-22', 5_000_00), at(1, '2026-11-20', 105_500_00), at(1, '2026-12-21', 105_000_00), at(2, '2026-11-20', 200_000_00), at(3, '2026-11-20', -1_000_00)],
      since,
      today,
    )!;
    expect(c.from).toBe('2026-11-24');
    expect(c.accounts.map((a) => [a.accountId, a.changeCents])).toEqual([[1, -100_500_00], [3, -200_00], [2, 100_00]]);
    expect(c.accounts[0]!.biggest).toEqual({ date: '2026-12-22', cents: -100_000_00 });
    // Not in the history yet: the move is today's.
    expect(c.accounts[1]!.biggest).toEqual({ date: today, cents: -200_00 });
    expect(c.changeCents).toBe(c.accounts.reduce((s, a) => s + a.changeCents, 0));
    expect(c.endCents).toBe(accounts.reduce((s, a) => s + a.balanceCents, 0));
    expect(changeLine(c)).toBe('-$100,600 since Nov 24');
  });

  it('says when an account is new, and leaves out hidden and removed ones', () => {
    const c = netWorthChangeOf(
      [acct(1, 100), acct(2, -30_000_000), acct(3, 999, true)],
      [at(1, '2026-11-01', 100), at(2, '2026-12-10', -30_000_000), at(3, '2026-11-01', 5), at(9, '2026-10-01', 7)],
      since,
      today,
    )!;
    expect(c).toMatchObject({ startCents: 100, endCents: -29_999_900 });
    expect(c.accounts).toEqual([
      { accountId: 2, startCents: 0, endCents: -30_000_000, changeCents: -30_000_000, addedOn: '2026-12-10', biggest: { date: '2026-12-10', cents: -30_000_000 } },
    ]);
  });

  it('starts at the first recorded day when history is shorter, and needs an earlier day', () => {
    expect(netWorthChangeOf([acct(1, 300)], [at(1, '2026-12-20', 200)], since, today)).toMatchObject({ from: '2026-12-20', changeCents: 100 });
    expect(netWorthChangeOf([acct(1, 300)], [at(1, today, 300)], since, today)).toBeNull();
    expect(netWorthChangeOf([], [], since, today)).toBeNull();
    const flat = netWorthChangeOf([acct(1, 300)], [at(1, '2026-12-20', 300)], since, today)!;
    expect(flat.accounts).toEqual([]);
    expect(changeLine(flat)).toBe('No change since Dec 20');
  });

  it('reads the range from the link, or 30 days', () => {
    expect([changeDays('7'), changeDays('365'), changeDays('abc'), changeDays(undefined)]).toEqual([7, 365, 30, 30]);
  });
});
