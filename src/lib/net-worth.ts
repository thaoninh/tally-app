import type { AccountType } from '@/db/schema';
import { money, shortDate } from './format';

/**
 * Net worth and its one assets/liabilities breakdown (QA 2026-12-18: Ask Tally gave a phone and a
 * laptop different assets and liabilities for the same net worth, one with the mortgages taken off
 * the homes' value). Everything that splits net worth into what you own and what you owe uses this:
 * Home's hero, Accounts' balance sheet and every assistant answer.
 *
 * The split is gross, by each visible account's own balance: an account with money in it is an asset
 * (homes at their estimated value), one with a balance owed is a liability (mortgages, loans, cards).
 * Nothing is netted, so a mortgage is never taken off its home's value. Hidden accounts don't count.
 * Liabilities are positive amounts owed; assets − liabilities = net worth, to the cent.
 */

type Balance = { hidden: boolean; balanceCents: number };
type TypedBalance = Balance & { type: AccountType };

export type SheetKind = { key: string; label: string; basis: string; cents: number };

export const ASSET_KINDS: { key: string; label: string; basis: string; types: AccountType[] }[] = [
  { key: 'cash', label: 'Cash', basis: 'cash', types: ['checking', 'savings'] },
  { key: 'investments', label: 'Investments', basis: 'investments', types: ['investment'] },
  { key: 'retirement', label: 'Retirement', basis: 'retirement', types: ['retirement'] },
  { key: 'real_estate', label: 'Real estate', basis: 'homes at estimated value', types: ['real_estate'] },
  // Anything else with money in it, a card or loan paid past zero included.
  { key: 'other', label: 'Other', basis: 'other', types: [] },
];
export const LIABILITY_KINDS: { key: string; label: string; basis: string; types: AccountType[] }[] = [
  { key: 'credit_card', label: 'Credit cards', basis: 'credit cards', types: ['credit_card'] },
  { key: 'loan', label: 'Loans & mortgages', basis: 'mortgages and loans', types: ['loan'] },
  { key: 'other', label: 'Other', basis: 'other debts', types: [] },
];

function byKind(rows: TypedBalance[], kinds: typeof ASSET_KINDS, sign: 1 | -1): SheetKind[] {
  const listed = new Set(kinds.flatMap((k) => k.types));
  return kinds
    .map(({ key, label, basis, types }) => ({
      key,
      label,
      basis,
      cents: sign * rows.filter((a) => (types.length ? types.includes(a.type) : !listed.has(a.type))).reduce((s, a) => s + a.balanceCents, 0),
    }))
    .filter((k) => k.cents > 0);
}

/** Net worth from account balances, as Home shows it. `debtsCents` is negative (what's owed, signed). */
export function netWorthOf(accounts: Balance[]) {
  const visible = accounts.filter((a) => !a.hidden);
  const netWorthCents = visible.reduce((s, a) => s + a.balanceCents, 0);
  const assetsCents = visible.filter((a) => a.balanceCents > 0).reduce((s, a) => s + a.balanceCents, 0);
  return { netWorthCents, assetsCents, debtsCents: netWorthCents - assetsCents };
}

export type BalanceSheet = {
  netWorthCents: number;
  assetsCents: number;
  /** What's owed, as a positive amount. */
  liabilitiesCents: number;
  assets: SheetKind[];
  liabilities: SheetKind[];
};

/** Net worth split into assets and liabilities by kind. Totals always match `netWorthOf`. */
export function balanceSheetOf(accounts: TypedBalance[]): BalanceSheet {
  const { netWorthCents, assetsCents, debtsCents } = netWorthOf(accounts);
  const visible = accounts.filter((a) => !a.hidden);
  return {
    netWorthCents,
    assetsCents,
    liabilitiesCents: 0 - debtsCents,
    assets: byKind(visible.filter((a) => a.balanceCents > 0), ASSET_KINDS, 1),
    liabilities: byKind(visible.filter((a) => a.balanceCents < 0), LIABILITY_KINDS, -1),
  };
}

const basisOf = (kinds: SheetKind[]) => (kinds.length ? kinds.map((k) => k.basis).join(', ') : 'none');

/** "Dec 17, 2026". */
const asOf = (today: string) => `${shortDate(today)}, ${today.slice(0, 4)}`;

/**
 * The one sentence every assistant answer uses for net worth, with what each side covers:
 * "Assets $X (cash, investments, homes at estimated value) − liabilities $Y (credit cards,
 * mortgages and loans) = net worth $Z, as of Dec 17, 2026, from your account balances." Liabilities are
 * written as a positive amount owed, never "-$Y".
 */
export function netWorthStatement(sheet: BalanceSheet, today: string): string {
  return (
    `Assets ${money(sheet.assetsCents)} (${basisOf(sheet.assets)}) − liabilities ${money(sheet.liabilitiesCents)} (${basisOf(sheet.liabilities)})` +
    ` = net worth ${money(sheet.netWorthCents)}, as of ${asOf(today)}, from your account balances.`
  );
}
