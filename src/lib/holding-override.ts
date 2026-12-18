/** What the brokerage sent for a holding, and your correction to it. */
export type OverrideFields = {
  quantity: number | null;
  costBasisCents: number | null;
  plaidQuantity: number;
  plaidCostBasisCents: number | null;
};

/** What the brokerage says, kept beside your edit so the page can show both. */
export type HoldingEdit = { plaidQuantity: number; plaidValueCents: number; plaidCostBasisCents: number | null };

type Position = { quantity: number; price: number; valueCents: number; costBasisCents: number | null };

/** Share counts come back from Plaid as floats; treat anything this close as the same count. */
const SAME_SHARES = 1e-6;

/**
 * The cost basis to save for a position this refresh. Brokerages sometimes send no cost basis for a
 * holding they sent one for the day before (QA 2026-12-18: four holdings dropped out of the gain after a
 * Refresh). While the share count is the same, the cost hasn't changed, so the last known cost is kept
 * (`kept`). A different share count means a buy or sale whose cost isn't known, so it stays unknown.
 */
export function costToSave(
  previous: { quantity: number; costBasisCents: number | null } | undefined,
  next: { quantity: number; costBasisCents: number | null },
): { costBasisCents: number | null; kept: boolean } {
  if (next.costBasisCents !== null || !previous || previous.costBasisCents === null) return { costBasisCents: next.costBasisCents, kept: false };
  if (Math.abs(previous.quantity - next.quantity) >= SAME_SHARES) return { costBasisCents: null, kept: false };
  return { costBasisCents: previous.costBasisCents, kept: true };
}

/** True while the brokerage still sends exactly what it sent when you saved the edit. */
export function overrideStillApplies(holding: Position, o: OverrideFields): boolean {
  return Math.abs(holding.quantity - o.plaidQuantity) < SAME_SHARES && holding.costBasisCents === o.plaidCostBasisCents;
}

/**
 * Your edit applied to a brokerage holding. A new share count is valued at the brokerage's price.
 * An edit made stale by newer brokerage numbers is ignored.
 */
export function applyOverride<T extends Position>(holding: T, o: OverrideFields | null): T & { edited: HoldingEdit | null } {
  if (!o || !overrideStillApplies(holding, o)) return { ...holding, edited: null };
  const quantity = o.quantity ?? holding.quantity;
  return {
    ...holding,
    quantity,
    valueCents: o.quantity === null ? holding.valueCents : Math.round(quantity * holding.price * 100),
    costBasisCents: o.costBasisCents ?? holding.costBasisCents,
    edited: { plaidQuantity: holding.quantity, plaidValueCents: holding.valueCents, plaidCostBasisCents: holding.costBasisCents },
  };
}

/** Cost basis as you typed it: the total, or the cost per share times the shares you own. */
export type CostInput = { totalCents: number } | { perShare: number };

export function costBasisCents(cost: CostInput, shares: number): number {
  return 'totalCents' in cost ? cost.totalCents : Math.round(cost.perShare * shares * 100);
}
