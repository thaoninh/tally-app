import { describe, expect, it } from 'vitest';
import type { ReportTxn } from './report';
import { projectYear, sameDayLastYear, yearOutlook, yearPromptLines, yearReview } from './year';

const txn = (date: string, kind: 'income' | 'expense', cents: number, categoryId: number | null = 1, extra: Partial<ReportTxn> = {}): ReportTxn => ({
  id: 1,
  date,
  kind,
  area: 'personal',
  categoryId,
  accountId: 1,
  merchant: 'Shop',
  description: '',
  recurring: false,
  fixedCost: false,
  source: 'plaid',
  cents,
  ...extra,
});
const names = (id: number | null) => ({ 1: 'Groceries', 2: 'Dining', 3: 'Travel' })[id as 1 | 2 | 3] ?? 'No category';

describe('sameDayLastYear', () => {
  it('moves back a year and turns Feb 29 into Feb 28', () => {
    expect(sameDayLastYear('2026-11-24')).toBe('2025-11-24');
    expect(sameDayLastYear('2028-02-29')).toBe('2027-02-28');
  });
});

describe('yearReview', () => {
  const rows = [
    // Last year: Jan, same days, and after this date.
    txn('2025-01-05', 'income', 500_000),
    txn('2025-01-10', 'expense', 100_000, 1),
    txn('2025-06-01', 'expense', 50_000, 2),
    txn('2025-11-24', 'expense', 10_000, 1), // last day of the comparison window
    txn('2025-12-20', 'expense', 80_000, 3), // after this date last year
    txn('2025-12-28', 'income', 100_000),
    // This year.
    txn('2026-01-02', 'income', 600_000),
    txn('2026-02-10', 'expense', 120_000, 1),
    txn('2026-07-04', 'expense', 150_000, 2),
    txn('2026-08-01', 'expense', -10_000, 2), // a refund
    txn('2026-11-25', 'expense', 99_999, 1), // tomorrow: not counted
  ];
  const r = yearReview(rows, '2026-11-24', names);

  it('compares this year so far with the same days last year', () => {
    expect(r).toMatchObject({ year: 2026, from: '2026-01-01', lastFrom: '2025-01-01', lastTo: '2025-11-24', hasLastYear: true, daysElapsed: 328, daysInYear: 365 });
    expect(r.thisYear).toMatchObject({ income: 600_000, spending: 260_000, net: 340_000 });
    expect(r.lastYear).toMatchObject({ income: 500_000, spending: 160_000 });
    expect(r.lastFullYear).toMatchObject({ income: 600_000, spending: 240_000 });
  });

  it('lists spending categories with last year next to them, refunds netted', () => {
    expect(r.categories).toEqual([
      { name: 'Dining', cents: 140_000, lastCents: 50_000, changeCents: 90_000 },
      { name: 'Groceries', cents: 120_000, lastCents: 110_000, changeCents: 10_000 },
    ]);
  });

  it('leaves comparisons out when last year’s data starts late', () => {
    const late = yearReview([txn('2025-11-01', 'expense', 5_000), txn('2026-03-01', 'expense', 7_000)], '2026-11-24', names);
    expect(late.hasLastYear).toBe(false);
    expect(late.categories).toEqual([{ name: 'Groceries', cents: 7_000, lastCents: 0, changeCents: 7_000 }]);
  });

  it('projects the year from the rest of last year, scaled to this year', () => {
    // Spending is 260/160 of last year so far; the rest of last year was 80,000.
    expect(projectYear(r)).toEqual({ basis: 'last-year', spendingCents: 260_000 + Math.round(80_000 * (260_000 / 160_000)), incomeCents: 600_000 + 120_000, netCents: 720_000 - 390_000 });
  });

  it('projects from the daily pace without last year', () => {
    const pace = yearReview([txn('2026-01-10', 'expense', 73_000)], '2026-03-01', names);
    expect(projectYear(pace)).toMatchObject({ basis: 'pace', spendingCents: Math.round((73_000 * 365) / 60) });
  });
});

describe('yearOutlook', () => {
  const rows = [
    txn('2025-01-05', 'income', 1_000_000),
    txn('2025-02-01', 'expense', 200_000, 1),
    txn('2025-03-01', 'expense', 100_000, 2),
    txn('2025-10-01', 'expense', 200_000, 3),
    txn('2026-01-05', 'income', 1_000_000),
    txn('2026-02-01', 'expense', 200_000, 1),
    txn('2026-03-01', 'expense', 400_000, 2),
  ];

  it('looks at the rest of the year early on, with a monthly figure to match last year', () => {
    const o = yearOutlook(yearReview(rows, '2026-04-15', names));
    expect(o.mode).toBe('rest');
    expect(o.title).toBe('The rest of 2026');
    const titles = o.items.map((i) => i.title);
    expect(titles[0]).toMatch(/^2026 is on track for about \$/);
    expect(titles).toContain('Spending is +100% on the same days last year');
    expect(titles).toContain('You’re keeping 40% of what comes in');
    expect(titles.some((t) => t.startsWith('Dining is up $3,000'))).toBe(true);
    // Already past all of last year's spending by April.
    expect(titles).toContain('This year has already passed last year’s $5,000');
  });

  it('gives a monthly figure to finish at last year’s spending when there is room', () => {
    const o = yearOutlook(yearReview([...rows.slice(0, 4), txn('2026-01-05', 'income', 1_000_000), txn('2026-03-01', 'expense', 360_000, 1)], '2026-04-30', names));
    // $5,000 last year; $3,600 spent; 8 months and a day left.
    expect(o.items.at(-1)!.title).toBe('To match last year, keep to about $174 a month');
  });

  it('plans next year from October on', () => {
    const o = yearOutlook(yearReview(rows, '2026-11-24', names));
    expect(o.mode).toBe('next');
    expect(o.title).toBe('Looking ahead to 2027');
    expect(o.items.some((i) => i.title.startsWith('A starting budget for 2027'))).toBe(true);
    expect(o.items.find((i) => i.title.startsWith('Dining'))!.detail).toContain('monthly limit for 2027');
  });

  it('does not suggest a $0 limit for a category that is new this year', () => {
    const withGifts = (id: number | null) => (id === 4 ? 'Gifts' : names(id));
    const o = yearOutlook(yearReview([...rows, txn('2026-05-01', 'expense', 300_000, 4)], '2026-11-24', withGifts));
    const gifts = o.items.find((i) => i.title.startsWith('Gifts'))!;
    expect(gifts.title).toBe('Gifts is up $3,000');
    expect(gifts.detail).toMatch(/^New this year/);
  });

  it('gives prompt lines with totals and categories only', () => {
    const r = yearReview(rows, '2026-11-24', names);
    const lines = yearPromptLines(r, yearOutlook(r), 12.34);
    expect(lines[0]).toBe('## This year (2026-01-01 to 2026-11-24)');
    expect(lines).toContain('- Dining: $4000 (same days last year $1000)');
    expect(lines).toContain("Investments since Jan 1 (today's shares): 12.3%.");
  });
});
