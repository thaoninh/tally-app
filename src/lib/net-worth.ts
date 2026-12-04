/**
 * Net worth from account balances, as Home shows it (bug #35 moved it here so the Tally agent says
 * the same number). Hidden accounts don't count; card and loan balances are negative.
 */
export function netWorthOf(accounts: { hidden: boolean; balanceCents: number }[]) {
  const visible = accounts.filter((a) => !a.hidden);
  const netWorthCents = visible.reduce((s, a) => s + a.balanceCents, 0);
  const assetsCents = visible.filter((a) => a.balanceCents > 0).reduce((s, a) => s + a.balanceCents, 0);
  return { netWorthCents, assetsCents, debtsCents: netWorthCents - assetsCents };
}
