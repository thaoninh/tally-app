import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { holdingOverrides, holdings } from '@/db/schema';
import { costBasisCents, type CostInput } from '@/lib/holding-override';

export type OverrideInput = { quantity: number | null; cost: CostInput | null };

/**
 * Saves your correction to a brokerage holding. Leaving both fields to the brokerage clears it.
 * A cost per share is multiplied by the shares you own (your count, or the brokerage's).
 */
export async function setHoldingOverride(db: Db, accountId: number, securityId: number, input: OverrideInput) {
  const [holding] = await db
    .select({ quantity: holdings.quantity, costBasisCents: holdings.costBasisCents })
    .from(holdings)
    .where(and(eq(holdings.accountId, accountId), eq(holdings.securityId, securityId)));
  if (!holding) throw new Error('That holding is no longer in this account. Refresh the page.');
  if (input.quantity === null && input.cost === null) return clearHoldingOverride(db, accountId, securityId);
  const shares = input.quantity ?? holding.quantity;
  const row = {
    accountId,
    securityId,
    quantity: input.quantity,
    costBasisCents: input.cost === null ? null : costBasisCents(input.cost, shares),
    plaidQuantity: holding.quantity,
    plaidCostBasisCents: holding.costBasisCents,
    updatedAt: new Date(),
  };
  const { accountId: _a, securityId: _s, ...set } = row;
  void _a;
  void _s;
  await db.insert(holdingOverrides).values(row).onConflictDoUpdate({ target: [holdingOverrides.accountId, holdingOverrides.securityId], set });
}

export async function clearHoldingOverride(db: Db, accountId: number, securityId: number) {
  await db.delete(holdingOverrides).where(and(eq(holdingOverrides.accountId, accountId), eq(holdingOverrides.securityId, securityId)));
}

/** After a sync: drop your edits for holdings whose brokerage numbers have since changed. */
export async function dropStaleOverrides(db: Pick<Db, 'execute'>, accountId: number) {
  await db.execute(sql`
    delete from ${holdingOverrides} o
    using ${holdings} h
    where o.account_id = ${accountId}
      and h.account_id = o.account_id and h.security_id = o.security_id
      and (abs(h.quantity - o.plaid_quantity) >= 1e-6 or h.cost_basis_cents is distinct from o.plaid_cost_basis_cents)
  `);
}
