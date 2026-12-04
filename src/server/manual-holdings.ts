import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { accountLabel, accounts, manualHoldings } from '@/db/schema';
import type { HoldingRow } from './data';

export type ManualHoldingInput = { name: string; ticker: string | null; type: string | null; percent: number; shares: number | null };

/** A holding you entered, shaped like one from the brokerage so the Holdings list can show it. */
export type ManualHoldingRow = HoldingRow & { manualId: number; percent: number; shares: number | null };

/** Your entered holdings (hidden accounts left out), valued as their share of today's balance. */
export async function listManualHoldings(db: Db): Promise<ManualHoldingRow[]> {
  const rows = await db
    .select({ h: manualHoldings, accountName: accountLabel, institutionName: accounts.institutionName, balanceCents: accounts.balanceCents, hidden: accounts.hidden })
    .from(manualHoldings)
    .innerJoin(accounts, eq(accounts.id, manualHoldings.accountId))
    .orderBy(asc(manualHoldings.accountId), asc(manualHoldings.id));
  return rows
    .filter((r) => !r.hidden)
    .map(({ h, accountName, institutionName, balanceCents }) => {
      const valueCents = Math.round((balanceCents * h.percent) / 100);
      return {
        manualId: h.id,
        percent: h.percent,
        shares: h.shares,
        accountId: h.accountId,
        accountName,
        institutionName,
        // Negative, so it never clashes with a brokerage security's id.
        securityId: -h.id,
        ticker: h.ticker,
        name: h.name,
        type: h.type,
        isCash: h.type === 'cash',
        quantity: h.shares ?? 0,
        price: h.shares ? valueCents / 100 / h.shares : 0,
        priceDate: null,
        valueCents,
        costBasisCents: null,
        edited: null,
      };
    });
}

const clean = (input: ManualHoldingInput) => ({
  name: input.name.trim(),
  ticker: input.ticker?.trim().toUpperCase() || null,
  type: input.type,
  percent: input.percent,
  shares: input.shares,
});

export async function addManualHolding(db: Db, accountId: number, input: ManualHoldingInput) {
  const [row] = await db
    .insert(manualHoldings)
    .values({ accountId, ...clean(input) })
    .returning({ id: manualHoldings.id });
  return row!.id;
}

export async function updateManualHolding(db: Db, id: number, input: ManualHoldingInput) {
  await db
    .update(manualHoldings)
    .set({ ...clean(input), updatedAt: new Date() })
    .where(eq(manualHoldings.id, id));
}

export async function deleteManualHolding(db: Db, id: number) {
  await db.delete(manualHoldings).where(eq(manualHoldings.id, id));
}
