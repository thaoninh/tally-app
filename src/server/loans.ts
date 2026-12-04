import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '@/db';
import { accountLabel, accounts, balanceHistory, categories, loanDetails } from '@/db/schema';
import { getHome, refreshHomeValues, saveHomeForMortgage } from './homes';
import { todayIso } from '@/lib/format';
import { balanceOn, interestInYear, nextDueDate, payoff, type LoanTerms } from '@/lib/loan';

export type MortgageInput = {
  name: string;
  lender: string | null;
  ratePercent: number;
  paymentCents: number;
  escrowCents: number;
  paymentDay: number;
  balanceCents: number;
  balanceDate: string;
  propertyId: number | null;
  /** The home's address, for RentCast estimates. */
  address?: string | null;
  /** A value you enter yourself, shown beside RentCast's and the county's; you pick which counts. */
  homeValueCents?: number | null;
};

async function homeName(db: Db, propertyId: number | null) {
  if (propertyId === null) return 'Our home';
  const [p] = await db.select({ name: categories.name }).from(categories).where(eq(categories.id, propertyId));
  return p?.name ?? 'Property';
}

async function saveHome(db: Db, loanAccountId: number, input: MortgageInput) {
  if (input.address === undefined && input.homeValueCents === undefined) return;
  const homeId = await saveHomeForMortgage(db, loanAccountId, await homeName(db, input.propertyId), {
    address: input.address ?? null,
    manualValueCents: input.homeValueCents ?? null,
  });
  // A new or changed address gets its values straight away (up to three RentCast requests).
  if (homeId) await refreshHomeValues(db, { only: homeId });
}

function check(input: MortgageInput) {
  if (!input.name.trim()) throw new Error('Give the mortgage a name, such as "Home mortgage"');
  if (!(input.ratePercent >= 0 && input.ratePercent < 30)) throw new Error('Enter the interest rate as a percent, such as 6.25');
  if (!(input.paymentCents > 0)) throw new Error('Enter the monthly principal and interest payment');
  if (input.escrowCents < 0) throw new Error('Escrow cannot be negative');
  if (!(input.balanceCents >= 0)) throw new Error('Enter the balance you still owe');
  if (!Number.isInteger(input.paymentDay) || input.paymentDay < 1 || input.paymentDay > 31) {
    throw new Error('Enter the day of the month the payment is due (1–31)');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.balanceDate)) throw new Error('Enter the date of that balance');
  if (input.balanceDate > todayIso()) throw new Error('The balance date cannot be in the future');
}

async function checkProperty(db: Db, propertyId: number | null) {
  if (propertyId === null) return;
  const [p] = await db.select().from(categories).where(eq(categories.id, propertyId));
  if (!p || p.kind !== 'group') throw new Error('That property no longer exists');
}

const termsOf = (d: typeof loanDetails.$inferSelect): LoanTerms => ({
  ratePercent: d.ratePercent,
  paymentCents: d.paymentCents,
  paymentDay: d.paymentDay,
  statementBalanceCents: d.statementBalanceCents,
  statementDate: d.statementDate,
});

/** Sets today's balance of each manual loan from its schedule, and records it for net worth. */
export async function refreshManualLoans(db: Db, today = todayIso()) {
  const rows = await db.select().from(loanDetails);
  for (const d of rows) {
    const owed = balanceOn(termsOf(d), today);
    await db
      .update(accounts)
      .set({ balanceCents: -owed, balanceUpdatedAt: new Date() })
      .where(eq(accounts.id, d.accountId));
    await db
      .insert(balanceHistory)
      .values({ accountId: d.accountId, date: today, balanceCents: -owed })
      .onConflictDoUpdate({ target: [balanceHistory.accountId, balanceHistory.date], set: { balanceCents: -owed } });
  }
}

export async function createMortgage(db: Db, input: MortgageInput): Promise<number> {
  check(input);
  await checkProperty(db, input.propertyId);
  const id = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const [account] = await tx
      .insert(accounts)
      .values({
        name: input.name.trim(),
        type: 'loan',
        subtype: 'mortgage',
        institutionName: input.lender?.trim() || null,
        balanceCents: -input.balanceCents,
        balanceUpdatedAt: new Date(),
      })
      .returning({ id: accounts.id });
    await tx.insert(loanDetails).values({
      accountId: account!.id,
      lender: input.lender?.trim() || null,
      ratePercent: input.ratePercent,
      paymentCents: input.paymentCents,
      escrowCents: input.escrowCents,
      paymentDay: input.paymentDay,
      statementBalanceCents: input.balanceCents,
      statementDate: input.balanceDate,
      propertyId: input.propertyId,
    });
    return account!.id;
  });
  await saveHome(db, id, input);
  await refreshManualLoans(db);
  return id;
}

export async function updateMortgage(db: Db, accountId: number, input: MortgageInput) {
  check(input);
  await checkProperty(db, input.propertyId);
  const [existing] = await db.select().from(loanDetails).where(eq(loanDetails.accountId, accountId));
  if (!existing) throw new Error('That mortgage no longer exists');
  await db
    .update(accounts)
    .set({ name: input.name.trim(), institutionName: input.lender?.trim() || null })
    .where(eq(accounts.id, accountId));
  await db
    .update(loanDetails)
    .set({
      lender: input.lender?.trim() || null,
      ratePercent: input.ratePercent,
      paymentCents: input.paymentCents,
      escrowCents: input.escrowCents,
      paymentDay: input.paymentDay,
      statementBalanceCents: input.balanceCents,
      statementDate: input.balanceDate,
      propertyId: input.propertyId,
      updatedAt: new Date(),
    })
    .where(eq(loanDetails.accountId, accountId));
  await saveHome(db, accountId, input);
  await refreshManualLoans(db);
}

/** Removes a manual mortgage and its balance history. Transactions are not affected. */
export async function deleteMortgage(db: Db, accountId: number) {
  const [existing] = await db.select().from(loanDetails).where(eq(loanDetails.accountId, accountId));
  if (!existing) throw new Error('That mortgage no longer exists');
  if (existing.homeAccountId) await db.delete(accounts).where(eq(accounts.id, existing.homeAccountId));
  await db.delete(accounts).where(and(eq(accounts.id, accountId), isNull(accounts.plaidItemId)));
}

export async function listMortgages(db: Db, today = todayIso()) {
  const rows = await db
    .select({ details: loanDetails, name: accountLabel, hidden: accounts.hidden, propertyName: categories.name })
    .from(loanDetails)
    .innerJoin(accounts, eq(accounts.id, loanDetails.accountId))
    .leftJoin(categories, eq(categories.id, loanDetails.propertyId));
  const year = Number(today.slice(0, 4));
  const homes = new Map(
    await Promise.all(rows.map(async (r) => [r.details.accountId, await getHome(db, r.details.homeAccountId)] as const)),
  );
  return rows.map(({ details, name, hidden, propertyName }) => {
    const terms = termsOf(details);
    const home = homes.get(details.accountId) ?? null;
    const balanceCents = balanceOn(terms, today);
    return {
      home: home && {
        accountId: home.accountId,
        address: home.address,
        valueCents: home.valueCents,
        /** The value actually counted (falls back when the chosen one is missing). */
        source: home.source,
        /** The value you chose to count. */
        valueSource: home.valueSource,
        estimateCents: home.estimateCents,
        estimateLowCents: home.estimateLowCents,
        estimateHighCents: home.estimateHighCents,
        estimatedAt: home.estimatedAt,
        estimateError: home.estimateError,
        manualValueCents: home.manualValueCents,
        manualDate: home.manualDate,
        countyValueCents: home.countyValueCents,
        countyYear: home.countyYear,
        countyError: home.countyError,
        rentCents: home.rentCents,
        rentLowCents: home.rentLowCents,
        rentHighCents: home.rentHighCents,
        rentFetchedAt: home.rentFetchedAt,
        rentError: home.rentError,
        equityCents: home.valueCents - balanceCents,
      },
      accountId: details.accountId,
      name,
      hidden,
      lender: details.lender,
      ratePercent: details.ratePercent,
      paymentCents: details.paymentCents,
      escrowCents: details.escrowCents,
      paymentDay: details.paymentDay,
      statementBalanceCents: details.statementBalanceCents,
      statementDate: details.statementDate,
      propertyId: details.propertyId,
      propertyName,
      balanceCents: balanceOn(terms, today),
      nextPayment: nextDueDate(today, details.paymentDay),
      interestThisYearCents: interestInYear(terms, year, today),
      interestFullYearCents: interestInYear(terms, year),
      payoff: payoff(terms, today),
    };
  });
}

export type MortgageRow = Awaited<ReturnType<typeof listMortgages>>[number];
