import type { AccountType } from '@/db/schema';

/**
 * Plaid's personal finance categories, mapped to the starter category names. Detailed codes are
 * checked first, then prefixes. Anything not listed is left uncategorized and shows up in Review.
 * Money coming in from someone else (a Zelle from a tenant, for example) is deliberately left for
 * you to file, so rent is not hidden as a transfer.
 */
const DETAILED: Record<string, string> = {
  INCOME_WAGES: 'Paycheck',
  INCOME_DIVIDENDS: 'Interest & dividends',
  INCOME_INTEREST_EARNED: 'Interest & dividends',
  INCOME_TAX_REFUND: 'Refunds & other income',
  TRANSFER_IN_SAVINGS: 'Transfer',
  TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS: 'Transfer',
  TRANSFER_OUT_SAVINGS: 'Transfer',
  TRANSFER_OUT_ACCOUNT_TRANSFER: 'Transfer',
  TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS: 'Investment contribution',
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'Credit card payment',
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'Mortgage & rent',
  LOAN_PAYMENTS_CAR_PAYMENT: 'Gas & car',
  RENT_AND_UTILITIES_RENT: 'Mortgage & rent',
  RENT_AND_UTILITIES_TELEPHONE: 'Phone & internet',
  RENT_AND_UTILITIES_INTERNET_AND_CABLE: 'Phone & internet',
  FOOD_AND_DRINK_GROCERIES: 'Groceries',
  FOOD_AND_DRINK_COFFEE: 'Coffee',
  ENTERTAINMENT_TV_AND_MOVIES: 'Subscriptions',
  ENTERTAINMENT_MUSIC_AND_AUDIO: 'Subscriptions',
  GENERAL_SERVICES_INSURANCE: 'Insurance',
  GENERAL_SERVICES_EDUCATION: 'Kids & education',
  GENERAL_SERVICES_CHILDCARE: 'Kids & education',
  GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT: 'Taxes',
  GOVERNMENT_AND_NON_PROFIT_DONATIONS: 'Gifts & donations',
  GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES: 'Gifts & donations',
};

const PREFIX: [string, string][] = [
  ['RENT_AND_UTILITIES_', 'Utilities'],
  ['FOOD_AND_DRINK_', 'Restaurants'],
  ['TRANSPORTATION_', 'Gas & car'],
  ['TRAVEL_', 'Travel'],
  ['GENERAL_MERCHANDISE_', 'Shopping'],
  ['HOME_IMPROVEMENT_', 'Shopping'],
  ['MEDICAL_', 'Health'],
  ['PERSONAL_CARE_', 'Health'],
  ['ENTERTAINMENT_', 'Entertainment'],
  ['BANK_FEES_', 'Fees'],
];

export function plaidCategoryName(detailed: string | null | undefined): string | null {
  if (!detailed) return null;
  if (DETAILED[detailed]) return DETAILED[detailed];
  return PREFIX.find(([prefix]) => detailed.startsWith(prefix))?.[1] ?? null;
}

const BENEFIT =
  /statement credit|credit adj|reward|redemption|redeem|points|cash ?back|annual credit|travel credit|dining credit|uber cash|lyft credit|entertainment credit|bonus/i;
const PAYMENT = /payment|autopay|thank you|pymt/i;

/**
 * Money coming into a credit card that is not a payment or a merchant refund: statement credits,
 * points redemptions, cash back and sign-up bonuses. These count as credit card benefits.
 */
export function cardBenefitName(text: string): string | null {
  if (!BENEFIT.test(text) || PAYMENT.test(text)) return null;
  if (/points|redemption|redeem|reward/i.test(text)) return 'Points redemption';
  if (/cash ?back/i.test(text)) return 'Cash back';
  if (/bonus/i.test(text)) return 'Sign-up bonus';
  return 'Statement credit';
}

export type RuleLike = { id: number; match: string; accountId: number | null; categoryId: number };

/** The rule that applies: account-specific beats general, then the longest match wins. */
export function matchRule<R extends RuleLike>(
  rules: R[],
  text: string,
  accountId: number,
): R | null {
  const haystack = text.toLowerCase();
  let best: R | null = null;
  for (const rule of rules) {
    if (rule.accountId !== null && rule.accountId !== accountId) continue;
    const needle = rule.match.trim().toLowerCase();
    if (!needle || !haystack.includes(needle)) continue;
    if (
      !best ||
      (rule.accountId !== null && best.accountId === null) ||
      ((rule.accountId === null) === (best.accountId === null) && needle.length > best.match.length)
    ) {
      best = rule;
    }
  }
  return best;
}

export type FlagRule = { match: string; recurring: boolean; fixedCost: boolean };

/** The recurring / fixed cost marks for a transaction: the longest matching merchant rule wins. */
export function matchFlags(rules: FlagRule[], text: string): { recurring: boolean; fixedCost: boolean } {
  const haystack = text.toLowerCase();
  let best: FlagRule | null = null;
  for (const rule of rules) {
    const needle = rule.match.trim().toLowerCase();
    if (!needle || !haystack.includes(needle)) continue;
    if (!best || needle.length > best.match.trim().length) best = rule;
  }
  return { recurring: best?.recurring ?? false, fixedCost: best?.fixedCost ?? false };
}

export type Guess = { categoryId: number | null; by: 'rule' | 'auto' | null };

/** Rules first, then credit card benefits, then Plaid's category. */
export function guessCategory(input: {
  text: string;
  amountCents: number;
  accountId: number;
  accountType: AccountType;
  plaidDetailed: string | null;
  rules: RuleLike[];
  categoryIdByName: Map<string, number>;
}): Guess {
  const rule = matchRule(input.rules, input.text, input.accountId);
  if (rule) return { categoryId: rule.categoryId, by: 'rule' };
  const byName = (name: string | null) =>
    name ? (input.categoryIdByName.get(name.toLowerCase()) ?? null) : null;
  const isPayment = input.plaidDetailed?.startsWith('LOAN_PAYMENTS') ?? false;
  if (input.accountType === 'credit_card' && input.amountCents > 0 && !isPayment) {
    const benefit = byName(cardBenefitName(input.text));
    if (benefit !== null) return { categoryId: benefit, by: 'auto' };
  }
  const mapped = byName(plaidCategoryName(input.plaidDetailed));
  return mapped === null ? { categoryId: null, by: null } : { categoryId: mapped, by: 'auto' };
}

const RETIREMENT = /ira|401|403|457|roth|sep|simple|pension|retirement|keogh|tsp|thrift|annuity/i;
const SAVINGS = new Set(['savings', 'money market', 'cd', 'hsa', 'cash management']);

export function accountTypeOf(type: string, subtype: string | null): AccountType {
  switch (type) {
    case 'depository':
      return SAVINGS.has(subtype ?? '') ? 'savings' : 'checking';
    case 'credit':
      return 'credit_card';
    case 'loan':
      return 'loan';
    case 'investment':
    case 'brokerage':
      return RETIREMENT.test(subtype ?? '') ? 'retirement' : 'investment';
    default:
      return 'other';
  }
}

export const owes = (type: AccountType): boolean => type === 'credit_card' || type === 'loan';
