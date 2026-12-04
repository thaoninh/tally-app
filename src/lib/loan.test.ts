import { describe, expect, it } from 'vitest';
import { balanceOn, dueDates, forward, interestInYear, nextDueDate, payoff, type LoanTerms } from './loan';

// $300,000 at 6% with the standard 30-year payment of $1,798.65.
const loan: LoanTerms = {
  ratePercent: 6,
  paymentCents: 179865,
  paymentDay: 1,
  statementBalanceCents: 30_000_000,
  statementDate: '2026-01-15',
};

describe('mortgage schedule', () => {
  it('lists due dates, clamping to short months', () => {
    expect(dueDates('2026-01-15', '2026-04-30', 1)).toEqual(['2026-02-01', '2026-03-01', '2026-04-01']);
    expect(dueDates('2026-01-31', '2026-03-31', 31)).toEqual(['2026-02-28', '2026-03-31']);
    expect(nextDueDate('2026-11-18', 1)).toBe('2026-12-01');
    expect(nextDueDate('2026-11-01', 1)).toBe('2026-11-01');
  });

  it('splits each payment into interest and principal', () => {
    const [first] = forward(loan, '2026-02-28');
    expect(first).toEqual({ date: '2026-02-01', interestCents: 150000, principalCents: 29865, balanceCents: 29_970_135 });
    expect(balanceOn(loan, '2026-01-31')).toBe(30_000_000);
  });

  it('walks backward from the statement to the same numbers', () => {
    const later = { ...loan, statementBalanceCents: balanceOn(loan, '2026-11-15'), statementDate: '2026-11-15' };
    expect(Math.abs(balanceOn(later, '2026-01-15') - 30_000_000)).toBeLessThan(10);
    expect(Math.abs(interestInYear(later, 2026) - interestInYear(loan, 2026))).toBeLessThan(50);
  });

  it('pays off in 30 years and refuses a payment below the interest', () => {
    const p = payoff(loan, '2026-01-15');
    expect(p?.months).toBeGreaterThanOrEqual(359);
    expect(p?.months).toBeLessThanOrEqual(361);
    expect(payoff({ ...loan, paymentCents: 100000 }, '2026-01-15')).toBeNull();
  });
});
