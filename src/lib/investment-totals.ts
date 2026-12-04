/**
 * The Investments page's value, cost and gain for a set of accounts (bug #35 moved it here so the
 * Tally agent says the same numbers). Value is the accounts' balances. Gain counts brokerage holdings
 * with a cost basis, plus accounts with no holdings where you typed in a cost.
 */
export function investmentTotals(
  accounts: { id: number; balanceCents: number; costBasisCents: number | null }[],
  holdings: { accountId: number; valueCents: number; costBasisCents: number | null; isCash: boolean }[],
) {
  const valueCents = accounts.reduce((s, a) => s + a.balanceCents, 0);
  const withCost = holdings.filter((h) => h.costBasisCents !== null && !h.isCash);
  // Accounts with no holdings have no cost from the brokerage; count the cost you typed in for them.
  const heldIn = new Set(holdings.map((h) => h.accountId));
  const typedCost = accounts.filter((a) => !heldIn.has(a.id) && a.costBasisCents !== null);
  const costCents = withCost.reduce((s, h) => s + (h.costBasisCents ?? 0), 0) + typedCost.reduce((s, a) => s + a.costBasisCents!, 0);
  const gainCents = withCost.reduce((s, h) => s + h.valueCents, 0) + typedCost.reduce((s, a) => s + a.balanceCents, 0) - costCents;
  return { valueCents, costCents, gainCents, hasCost: withCost.length > 0 || typedCost.length > 0 };
}
