import { describe, expect, it } from 'vitest';
import { dueOf, expectedPredictions, paidMark, predictFromHistory, withExpectedAndPaid, type HistoryRow } from './predictions';
import { upcomingTotals } from './upcoming';

const items = [
  { id: 1, label: 'Water bill', amountCents: -8000, date: '2026-12-20', repeat: 'none' as const },
  { id: 2, label: 'Daycare', amountCents: -120000, date: '2026-10-31', repeat: 'monthly' as const },
  { id: 3, label: 'Bonus', amountCents: 500000, date: '2027-03-01', repeat: 'none' as const },
  { id: 4, label: 'Old bill', amountCents: -100, date: '2026-12-01', repeat: 'none' as const },
  { id: 5, label: 'Late bill', amountCents: -2500, date: '2026-12-14', repeat: 'none' as const },
];

describe('bills you add on Upcoming (QA 2026-12-17 #20)', () => {
  it('lists one-time and monthly ones in the range, an overdue one as due today', () => {
    const got = expectedPredictions(items, '2026-12-17', '2027-01-31');
    expect(got.map((p) => [p.key, p.date, p.due ?? null, p.amountCents, p.cadence, p.source])).toEqual([
      ['expected:1', '2026-12-20', null, -8000, 'once', 'expected'],
      // The 31st falls back to the last day of shorter months.
      ['expected:2', '2026-12-31', null, -120000, 'monthly', 'expected'],
      ['expected:2', '2027-01-31', null, -120000, 'monthly', 'expected'],
      ['expected:5', '2026-12-17', '2026-12-14', -2500, 'once', 'expected'],
    ]);
    // Jan 31's daycare, not marked paid, is still listed a day later.
    expect(expectedPredictions(items, '2027-02-01', '2027-03-05').map((p) => [p.key, p.date, dueOf(p)])).toEqual([
      ['expected:2', '2027-02-01', '2027-01-31'],
      ['expected:2', '2027-02-28', '2027-02-28'],
      ['expected:3', '2027-03-01', '2027-03-01'],
    ]);
    // Past the grace days it drops off.
    expect(expectedPredictions(items, '2027-02-08', '2027-02-10')).toEqual([]);
  });

  it('leaves out the ones marked paid, keyed by the day they were due, and totals the rest', () => {
    const history: HistoryRow[] = ['2026-08-15', '2026-09-15', '2026-10-15', '2026-11-15'].map((date) => ({
      date,
      amountCents: -4000,
      name: 'GYM',
      merchant: 'Gym',
      accountName: 'Checking',
      recurring: false,
    }));
    // The gym was due Dec 15 and hasn't shown up: listed today, scheduled the 15th.
    const predicted = predictFromHistory(history, '2026-12-17', '2026-12-23');
    expect(predicted.map((p) => [p.date, dueOf(p)])).toEqual([['2026-12-17', '2026-12-15']]);
    const expected = expectedPredictions(items, '2026-12-17', '2026-12-23');
    const all = withExpectedAndPaid(predicted, expected, new Set());
    expect(all.map((p) => p.label)).toEqual(['Gym', 'Late bill', 'Water bill']);
    expect(upcomingTotals(all)).toEqual({ outCents: 2500 + 4000 + 8000, inCents: 0 });

    const paid = new Set([paidMark('out:gym', '2026-12-15'), paidMark('expected:1', '2026-12-20')]);
    const left = withExpectedAndPaid(predicted, expected, paid);
    expect(left.map((p) => p.label)).toEqual(['Late bill']);
    expect(upcomingTotals(left)).toEqual({ outCents: 2500, inCents: 0 });
    // Still hidden the next day, when the overdue gym is shown on the 18th.
    const tomorrow = predictFromHistory(history, '2026-12-18', '2026-12-24');
    expect(withExpectedAndPaid(tomorrow, [], paid)).toEqual([]);
  });

  it('a monthly one marked paid this month is still expected next month', () => {
    const daycare = expectedPredictions([items[1]!], '2026-12-17', '2027-01-31');
    const left = withExpectedAndPaid([], daycare, new Set([paidMark('expected:2', '2026-12-31')]));
    expect(left.map((p) => p.date)).toEqual(['2027-01-31']);
  });

  it('totals money out and in', () => {
    expect(upcomingTotals([])).toEqual({ outCents: 0, inCents: 0 });
    expect(upcomingTotals([{ amountCents: -150 }, { amountCents: 900 }, { amountCents: -50 }])).toEqual({ outCents: 200, inCents: 900 });
  });
});
