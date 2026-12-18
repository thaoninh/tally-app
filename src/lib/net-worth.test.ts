import { describe, expect, it } from 'vitest';
import type { AccountType } from '@/db/schema';
import { balanceSheetOf, netWorthOf, netWorthStatement } from './net-worth';

const acct = (type: AccountType, balanceCents: number, hidden = false) => ({ type, balanceCents, hidden });

// Shaped like the staging household that got two different answers (QA 2026-12-18).
const household = [
  acct('checking', 4_512_345),
  acct('savings', 10_000_000),
  acct('investment', 150_000_000),
  acct('retirement', 43_455_131),
  acct('real_estate', 129_671_796),
  acct('loan', -127_671_796),
  acct('credit_card', -1_000_000),
  acct('credit_card', -746_703),
  acct('checking', 99_999_999, true),
];

describe('balanceSheetOf', () => {
  it('splits gross: homes at value as assets, mortgages and cards as liabilities, summing to Home’s net worth to the cent', () => {
    const home = netWorthOf(household);
    const sheet = balanceSheetOf(household);
    expect(sheet.netWorthCents).toBe(home.netWorthCents);
    expect(sheet.assetsCents).toBe(home.assetsCents);
    expect(sheet.liabilitiesCents).toBe(-home.debtsCents);
    expect(sheet.assetsCents - sheet.liabilitiesCents).toBe(sheet.netWorthCents);
    // The mortgage is not taken off the home.
    expect(sheet.assets.find((k) => k.key === 'real_estate')!.cents).toBe(129_671_796);
    expect(sheet.liabilities.map((k) => [k.key, k.cents])).toEqual([
      ['credit_card', 1_746_703],
      ['loan', 127_671_796],
    ]);
    expect(sheet.assets.reduce((s, k) => s + k.cents, 0)).toBe(sheet.assetsCents);
    expect(sheet.liabilities.reduce((s, k) => s + k.cents, 0)).toBe(sheet.liabilitiesCents);
  });

  it('puts a card paid past zero with the assets, so both sides still add up', () => {
    const sheet = balanceSheetOf([acct('checking', 10_000), acct('credit_card', 2_500), acct('credit_card', -4_000), acct('other', -1_000)]);
    expect(sheet.assets.map((k) => [k.key, k.cents])).toEqual([
      ['cash', 10_000],
      ['other', 2_500],
    ]);
    expect(sheet.liabilities.map((k) => [k.key, k.cents])).toEqual([
      ['credit_card', 4_000],
      ['other', 1_000],
    ]);
    expect(sheet.assetsCents - sheet.liabilitiesCents).toBe(netWorthOf([acct('checking', 10_000), acct('credit_card', 2_500), acct('credit_card', -4_000), acct('other', -1_000)]).netWorthCents);
  });
});

describe('netWorthStatement', () => {
  it('states both sides with what they cover, liabilities as a positive amount owed', () => {
    const text = netWorthStatement(balanceSheetOf(household), '2026-12-17');
    expect(text).toBe(
      'Assets $3,376,392.72 (cash, investments, retirement, homes at estimated value) − liabilities $1,294,184.99 (credit cards, mortgages and loans) = net worth $2,082,207.73, as of Dec 17, 2026, from your account balances.',
    );
    expect(text).not.toMatch(/-\$/);
  });

  it('says none when a side is empty', () => {
    expect(netWorthStatement(balanceSheetOf([acct('checking', 500)]), '2026-01-02')).toBe(
      'Assets $5.00 (cash) − liabilities $0.00 (none) = net worth $5.00, as of Jan 2, 2026, from your account balances.',
    );
  });
});
