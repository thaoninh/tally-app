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
