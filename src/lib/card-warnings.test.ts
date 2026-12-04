import { describe, expect, it } from 'vitest';
import { reviewCards } from './card-review';
import { cardWarnings, creditPeriod, monthEnd, stageFor } from './card-warnings';
import type { ReportTxn } from './report';

const today = '2026-12-04';
const window = { from: '2025-12-05', to: today };
let nextId = 1;
const row = (fields: Partial<ReportTxn> & Pick<ReportTxn, 'accountId' | 'kind' | 'cents'>): ReportTxn => ({
  id: nextId++,
  date: '2026-06-01',
  area: 'personal',
  categoryId: null,
  merchant: '',
  description: '',
  recurring: false,
  fixedCost: false,
  source: 'plaid',
  ...fields,
});
const nameOf = (id: number | null) => (id === 2 ? 'Points redemption' : id === 1 ? 'Statement credit' : 'No category');
const credit = (accountId: number, cents: number, description: string, date: string) =>
  row({ accountId, kind: 'income', area: 'card_benefit', categoryId: 1, cents, description, date });

const reserve = { id: 3, name: 'Sapphire Reserve', institutionName: 'Chase' };
const venture = { id: 10, name: 'Venture X', institutionName: 'Capital One' };
const plain = { id: 20, name: 'Some Card', institutionName: 'Bank' };
const rows = [
  row({ accountId: 3, kind: 'expense', cents: 79_500, description: 'ANNUAL MEMBERSHIP FEE', date: '2025-12-20' }),
  credit(3, 30_000, 'TRAVEL CREDIT $300/YEAR', '2026-06-01'),
  // The Edit was used in the first half only; dining in the second half.
  credit(3, 25_000, 'THE EDIT $500/YEAR CREDIT', '2026-03-01'),
  credit(3, 15_000, 'SAPPHIRE DINING CREDIT', '2026-08-01'),
  // The bank charged more than Tally's list says.
  row({ accountId: 10, kind: 'expense', cents: 49_500, description: 'CAPITAL ONE MEMBER FEE', date: '2026-11-01' }),
  row({ accountId: 20, kind: 'expense', cents: 9_500, description: 'ANNUAL FEE', date: '2025-12-30' }),
];
const perks = (accountId: number, key: string) => (accountId === 3 && key === 'apple' ? true : accountId === 3 && key === 'lyft' ? false : null);
const review = () => reviewCards([reserve, venture, plain], rows, nameOf, window, perks);

describe('card warnings', () => {
  it('reaches the closest stage once within it', () => {
    expect(stageFor([60, 14], 61)).toBeNull();
    expect(stageFor([60, 14], 60)).toBe(60);
    expect(stageFor([60, 14], 20)).toBe(60);
    expect(stageFor([60, 14], 14)).toBe(14);
    expect(stageFor([60, 14], 0)).toBe(14);
    expect(stageFor([60, 14], -1)).toBeNull();
  });

  it('knows when each kind of credit resets', () => {
    expect(creditPeriod('half', '2026-06-30', null)).toEqual({ start: '2026-01-01', end: '2026-06-30', share: 2 });
    expect(creditPeriod('half', '2026-07-01', null)).toEqual({ start: '2026-07-01', end: '2026-12-31', share: 2 });
    expect(creditPeriod('calendar', today, null)).toEqual({ start: '2026-01-01', end: '2026-12-31', share: 1 });
    expect(creditPeriod('anniversary', today, '2025-12-20')).toEqual({ start: '2025-12-20', end: '2026-12-19', share: 1 });
    expect(creditPeriod('anniversary', today, null)).toBeNull();
    // A fee that's overdue: Tally can't tell when this card year ends.
    expect(creditPeriod('anniversary', today, '2025-11-01')).toBeNull();
  });

  it('warns about fees, credits about to reset, benefits ending, perks to turn on and fee changes', () => {
    const warnings = cardWarnings(review(), today);
    const tags = warnings.map((w) => w.tag);
    expect(new Set(tags)).toEqual(
      new Set([
        'card-fee-3-2026-12-20',
        'card-fee-20-2026-12-30',
        'card-ending-3-select_hotels-2026-12-31-60',
        'card-reset-3-the_edit-2026-12-31-30',
        'card-reset-3-stubhub-2026-12-31-30',
        'card-activate-3-dashpass-lounges',
        'card-activate-10-lounges',
        'card-fee-changed-10-2026-11-01',
      ]),
    );
    // Soonest first; undated ones last.
    expect(warnings[0]!.due).toBe('2026-12-20');
    expect(warnings.at(-1)!.due).toBeNull();
    const by = Object.fromEntries(warnings.map((w) => [w.tag, w]));
    expect(by['card-reset-3-the_edit-2026-12-31-30']!.title).toBe('Chase Sapphire Reserve: use your $250 The Edit hotel credit by Dec 31, 2026');
    expect(by['card-ending-3-select_hotels-2026-12-31-60']!.body).toMatch(/^Not used yet, and it ends in 27 days/);
    expect(by['card-fee-3-2026-12-20']!.title).toMatch(/\$795 annual fee/);
    expect(by['card-fee-changed-10-2026-11-01']!.title).toBe('Capital One Venture X: fee was $495, not $395');
    expect(by['card-activate-3-dashpass-lounges']!.body).toMatch(/turned on with Chase/);
    // Used this half (dining), used this card year (travel credit), or marked "Not using" (Lyft): no warning.
    expect(tags.some((t) => /dining|travel_credit|lyft/.test(t))).toBe(false);
  });

  it('reminds about a monthly DoorDash credit not used this month, a week before it resets (bug #31)', () => {
    expect(monthEnd('2026-12')).toBe('2026-12-31');
    expect(monthEnd('2028-02')).toBe('2028-02-29');
    // Early in the month: nothing yet.
    expect(cardWarnings(review(), '2026-12-04').some((w) => w.tag.includes('doordash'))).toBe(false);
    const late = cardWarnings(review(), '2026-12-26').find((w) => w.tag === 'card-monthly-3-doordash-2026-12')!;
    expect(late).toMatchObject({ kind: 'reset', due: '2026-12-31', daysLeft: 5, title: 'Chase Sapphire Reserve: Up to $35/month DoorDash promos not used this month' });
    expect(late.body).toMatch(/this month’s \$35 is lost after Dec 31, 2026/);
    // A DoorDash charge this month: no reminder.
    const used = reviewCards([reserve], [...rows, row({ accountId: 3, kind: 'expense', cents: 2_500, merchant: 'DoorDash', date: '2026-12-10' })], nameOf, { from: '2025-12-27', to: '2026-12-26' }, perks);
    expect(cardWarnings(used, '2026-12-26').some((w) => w.tag.includes('doordash'))).toBe(false);
  });

  it('moves to the next stage as the day gets closer, with a new tag', () => {
    const warnings = cardWarnings(review(), '2026-12-26');
    expect(warnings.map((w) => w.tag)).toEqual(
      expect.arrayContaining(['card-ending-3-select_hotels-2026-12-31-14', 'card-reset-3-the_edit-2026-12-31-7']),
    );
    // Once it's gone, nothing more.
    expect(cardWarnings(review(), '2027-01-02').some((w) => /select_hotels|the_edit/.test(w.tag))).toBe(false);
  });

  it('announces a change the issuer made, 60 and 14 days before', () => {
    const r = review();
    r.cards.find((c) => c.accountId === 10)!.catalog!.changes.push({
      key: 'fee-2027',
      on: '2027-01-15',
      what: 'The annual fee goes up to $495.',
      watchOut: 'Check whether the travel credit still covers it.',
    });
    const change = cardWarnings(r, today).find((w) => w.kind === 'change');
    expect(change).toMatchObject({ tag: 'card-change-10-fee-2027-60', title: 'Capital One Venture X: changing Jan 15, 2027', daysLeft: 42 });
    expect(cardWarnings(r, '2027-01-05').find((w) => w.kind === 'change')?.tag).toBe('card-change-10-fee-2027-14');
    expect(cardWarnings(r, '2026-11-01').find((w) => w.kind === 'change')).toBeUndefined();
  });
});
