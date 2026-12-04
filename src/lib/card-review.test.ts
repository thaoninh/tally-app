import { describe, expect, it } from 'vitest';
import { buildCardPrompt, isAnnualFee, reviewCards, verdictOf } from './card-review';
import type { ReportTxn } from './report';

const window = { from: '2025-12-05', to: '2026-12-04' };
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
const names: Record<number, string> = { 1: 'Statement credit', 2: 'Points redemption', 3: 'Groceries', 4: 'Travel', 5: 'Cash back' };
const nameOf = (id: number | null) => (id === null ? 'No category' : names[id]!);

describe('isAnnualFee', () => {
  it('reads the ways banks write a card fee', () => {
    expect(isAnnualFee('ANNUAL FEE')).toBe(true);
    expect(isAnnualFee('Annual Membership Fee')).toBe(true);
    expect(isAnnualFee('PLATINUM CARD MEMBERSHIP FEE')).toBe(true);
    expect(isAnnualFee('Renewal Fee')).toBe(true);
    expect(isAnnualFee('CAPITAL ONE MEMBER FEE')).toBe(true);
  });
  it('leaves out other fees and ordinary charges', () => {
    expect(isAnnualFee('LATE FEE')).toBe(false);
    expect(isAnnualFee('FOREIGN TRANSACTION FEE')).toBe(false);
    expect(isAnnualFee('INTEREST CHARGE ON PURCHASES')).toBe(false);
    expect(isAnnualFee('Costco Annual Membership')).toBe(false);
    expect(isAnnualFee('WHOLE FOODS')).toBe(false);
    expect(isAnnualFee('DIRECT DEPOSIT - TRANSACTION FEE')).toBe(false);
    expect(isAnnualFee('SIE FEE')).toBe(false);
  });
});

describe('verdictOf', () => {
  it('compares benefits to the fee', () => {
    expect(verdictOf(0, 5000)).toBe('no_fee');
    expect(verdictOf(69500, 69500)).toBe('covered');
    expect(verdictOf(69500, 80000)).toBe('covered');
    expect(verdictOf(69500, 34750)).toBe('partly');
    expect(verdictOf(69500, 34749)).toBe('not_covered');
  });
});

describe('reviewCards', () => {
  const cards = [
    { id: 10, name: 'Platinum', institutionName: 'American Express' },
    { id: 11, name: 'Freedom', institutionName: 'Chase' },
    { id: 12, name: 'Unused card', institutionName: 'Bank' },
  ];
  const rows: ReportTxn[] = [
    row({ accountId: 10, kind: 'expense', cents: 69500, description: 'ANNUAL MEMBERSHIP FEE', date: '2026-03-01', categoryId: null }),
    row({ accountId: 10, kind: 'income', area: 'card_benefit', categoryId: 1, cents: 1500, merchant: 'Uber Cash', description: 'Uber Cash credit' }),
    row({ accountId: 10, kind: 'income', area: 'card_benefit', categoryId: 1, cents: 1500, merchant: 'Uber Cash', description: 'Uber Cash credit' }),
    row({ accountId: 10, kind: 'income', area: 'card_benefit', categoryId: 1, cents: 20000, merchant: '', description: 'Airline fee credit' }),
    row({ accountId: 10, kind: 'expense', cents: 120000, categoryId: 4, merchant: 'Delta' }),
    row({ accountId: 10, kind: 'expense', cents: 3500, categoryId: null, description: 'LATE FEE' }),
    row({ accountId: 11, kind: 'income', area: 'card_benefit', categoryId: 5, cents: 4210, description: 'CASH BACK REWARD' }),
    row({ accountId: 11, kind: 'expense', cents: 50000, categoryId: 3, merchant: 'Costco' }),
    row({ accountId: 11, kind: 'expense', cents: -2000, categoryId: 3, merchant: 'Costco' }),
    // Cash back deposited into checking (not a card): counted, but not toward one card.
    row({ accountId: 1, kind: 'income', area: 'card_benefit', categoryId: 5, cents: 3000, description: 'REWARDS DEPOSIT' }),
    // A paycheck on checking isn't a benefit.
    row({ accountId: 1, kind: 'income', area: 'job', cents: 400000 }),
  ];

  it('puts each fee next to its card’s benefits', () => {
    const review = reviewCards(cards, rows, nameOf, window);
    const platinum = review.cards.find((c) => c.accountId === 10)!;
    expect(platinum).toMatchObject({
      feeCents: 69500,
      lastFeeDate: '2026-03-01',
      benefitsCents: 23000,
      netCents: -46500,
      coveredPercent: 33,
      verdict: 'not_covered',
      spendingCents: 123500, // the late fee counts as spending, not as the card's price
    });
    expect(platinum.benefitTypes).toEqual([{ name: 'Statement credit', cents: 23000 }]);
    expect(platinum.credits).toEqual([
      { name: 'Airline fee credit', cents: 20000, count: 1 },
      { name: 'Uber Cash', cents: 3000, count: 2 },
    ]);
    const freedom = review.cards.find((c) => c.accountId === 11)!;
    expect(freedom).toMatchObject({ feeCents: 0, benefitsCents: 4210, verdict: 'no_fee', spendingCents: 48000, coveredPercent: null });
    expect(review.elsewhereCents).toBe(3000);
    // Only cards with a fee: Freedom's cash back doesn't count toward Platinum's fee.
    expect(review.totals).toEqual({ feeCents: 69500, benefitsCents: 23000, netCents: -46500 });
    // Cards with a fee come first.
    expect(review.cards[0]!.accountId).toBe(10);
  });

  it('takes a refunded fee back off', () => {
    const review = reviewCards(
      cards,
      [
        row({ accountId: 11, kind: 'expense', cents: 9500, description: 'ANNUAL FEE' }),
        row({ accountId: 11, kind: 'income', cents: 9500, description: 'ANNUAL FEE REVERSAL' }),
      ],
      nameOf,
      window,
    );
    const freedom = review.cards.find((c) => c.accountId === 11)!;
    expect(freedom).toMatchObject({ feeCents: 0, verdict: 'no_fee', benefitsCents: 0, lastFeeDate: null });
  });

  it('builds a prompt with whole dollars and nothing private, and none without activity', () => {
    const review = reviewCards(cards, rows, nameOf, window);
    const prompt = buildCardPrompt(review)!;
    expect(prompt).toContain('## Platinum (American Express)');
    expect(prompt).toContain('Annual fee charged: $695');
    expect(prompt).toContain('Benefits received: $230 (33% of the fee)');
    expect(prompt).toContain('- Uber Cash: 2×, $30 total');
    expect(prompt).toContain('Annual fee charged: none seen');
    expect(prompt).toContain('Card benefits paid into other accounts (not tied to one card): $30');
    expect(prompt).not.toContain('Unused card');
    expect(prompt).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(buildCardPrompt(reviewCards(cards, [], nameOf, window))).toBeNull();
  });
});
