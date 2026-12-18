import { percent } from './format';

type TotalsAccount = { id: number; balanceCents: number; costBasisCents: number | null };
type TotalsHolding = { accountId: number; valueCents: number; costBasisCents: number | null; isCash: boolean };

/**
 * The Investments page's value, cost and gain for a set of accounts (bug #35 moved it here so the
 * Tally agent says the same numbers). One definition (QA 2026-12-18):
 *
 * - Value is the accounts' balances, as the brokerage reports them.
 * - Gain = what's counted minus what it cost. Counted: each holding (not cash) with a cost basis
 *   from the brokerage or your correction, at its value; and each account whose brokerage sends no
 *   cost for anything it holds (or no holdings at all) but where you typed in a cost, at its balance.
 * - Everything else with a value is left out of the gain, and said so: holdings with no cost basis
 *   (`missingCostCount` / `missingCostValueCents`) and accounts with neither holdings nor a typed cost
 *   (`missingCostAccounts` / `missingCostAccountValueCents`). The page shows these beside the gain, so a
 *   holding losing its cost can't silently change the gain's sign.
 */
export function investmentTotals(accounts: TotalsAccount[], holdings: TotalsHolding[]) {
  const valueCents = accounts.reduce((s, a) => s + a.balanceCents, 0);
  const invested = holdings.filter((h) => !h.isCash);
  const heldIn = new Set(holdings.map((h) => h.accountId));
  const brokerageCostIn = new Set(invested.filter((h) => h.costBasisCents !== null).map((h) => h.accountId));
  // The cost you typed in counts for an account the brokerage gives no cost for, whether or not it lists
  // the holdings: so the gain doesn't jump when a brokerage starts (or stops) listing them.
  const typedCost = accounts.filter((a) => !brokerageCostIn.has(a.id) && a.costBasisCents !== null);
  const typedIds = new Set(typedCost.map((a) => a.id));
  const withCost = invested.filter((h) => h.costBasisCents !== null);
  const withoutCost = invested.filter((h) => h.costBasisCents === null && !typedIds.has(h.accountId));
  const noCostAccounts = accounts.filter((a) => !heldIn.has(a.id) && a.costBasisCents === null && a.balanceCents !== 0);
  const costCents = withCost.reduce((s, h) => s + h.costBasisCents!, 0) + typedCost.reduce((s, a) => s + a.costBasisCents!, 0);
  const countedValueCents = withCost.reduce((s, h) => s + h.valueCents, 0) + typedCost.reduce((s, a) => s + a.balanceCents, 0);
  return {
    valueCents,
    costCents,
    gainCents: countedValueCents - costCents,
    /** The value the gain is worked out on (holdings and accounts with a cost). */
    countedValueCents,
    hasCost: withCost.length > 0 || typedCost.length > 0,
    /** Accounts counted at the cost you typed in. */
    typedCostCount: typedCost.length,
    missingCostCount: withoutCost.length,
    missingCostValueCents: withoutCost.reduce((s, h) => s + h.valueCents, 0),
    missingCostAccounts: noCostAccounts.length,
    missingCostAccountValueCents: noCostAccounts.reduce((s, a) => s + a.balanceCents, 0),
  };
}

export type InvestmentTotals = ReturnType<typeof investmentTotals>;

/** "+3.2%": the gain as a share of the cost it's worked out on, or null with no cost. */
export const gainPercent = (t: Pick<InvestmentTotals, 'gainCents' | 'costCents'>): number | null => (t.costCents > 0 ? t.gainCents / t.costCents : null);

/**
 * What the gain is of, and what it leaves out, in one line under the gain:
 * "+0.6% on $538,047.00 cost · 4 holdings worth $385,820.00 have no cost basis and are left out".
 * Without any cost: "No cost basis" and what that covers.
 */
export function gainBasisText(
  t: Pick<InvestmentTotals, 'gainCents' | 'costCents' | 'missingCostCount' | 'missingCostValueCents' | 'missingCostAccounts' | 'missingCostAccountValueCents'>,
  money: (cents: number) => string,
): string {
  const left: string[] = [];
  if (t.missingCostCount > 0) {
    const many = t.missingCostCount !== 1;
    left.push(`${t.missingCostCount} holding${many ? 's' : ''} worth ${money(t.missingCostValueCents)} ${many ? 'have' : 'has'} no cost basis and ${many ? 'are' : 'is'} left out`);
  }
  if (t.missingCostAccounts > 0) {
    const many = t.missingCostAccounts !== 1;
    left.push(`${t.missingCostAccounts} account${many ? 's' : ''} worth ${money(t.missingCostAccountValueCents)} ${many ? 'have' : 'has'} no holdings or cost and ${many ? 'are' : 'is'} left out`);
  }
  const leftOut = left.join(' · ');
  if (t.costCents <= 0) return leftOut ? `No cost basis · ${leftOut}` : 'No cost basis';
  return `${percent(gainPercent(t), { signed: true })} on ${money(t.costCents)} cost${leftOut ? ` · ${leftOut}` : ''}`;
}
