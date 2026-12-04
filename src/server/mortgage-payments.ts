import { and, between, eq, lt } from 'drizzle-orm';
import type { Db } from '@/db';
import { accountLabel, accounts, categories, loanDetails, transactions, type Area } from '@/db/schema';
import { balanceOn, dueDates, payoff, type LoanTerms } from '@/lib/loan';
import { todayIso } from '@/lib/format';

/**
 * A mortgage payment Tally adds to cash flow from the mortgage itself, because no payment for it
 * shows up in your connected accounts (paid from a bank that isn't connected, for example).
 */
export type EstimatedPayment = {
  /** The mortgage's account. */
  accountId: number;
  name: string;
  lender: string | null;
  /** The due date. */
  date: string;
  /** Principal, interest and escrow: what leaves your bank each month. */
  cents: number;
  area: Area;
  categoryId: number | null;
};

const DAY = 86_400_000;
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** A bank payment this many days either side of the due date counts as that month's payment. */
const WINDOW = 20;

/**
 * When the loan's payments began. Tally isn't told, so it assumes a 30-year loan that ends on the
 * schedule's payoff date, and never later than the balance you entered.
 */
export function firstPaymentDate(terms: LoanTerms, today: string): string {
  const end = payoff(terms, today)?.date;
  if (!end) return terms.statementDate;
  const start = `${Number(end.slice(0, 4)) - 30}${end.slice(4)}`;
  const first = dueDates(shiftDay(start, -1), '2999-12-31', terms.paymentDay)[1] ?? start;
  return first < terms.statementDate ? first : terms.statementDate;
}

const near = (spentCents: number, target: number, share: number) => Math.abs(spentCents - target) <= Math.max(500, Math.round(target * share));

/**
 * Each mortgage's monthly payment due from `from` to `to` (never past today), unless a matching
 * payment is already in your transactions. Hidden mortgages are left out.
 */
export async function estimatedMortgagePayments(db: Db, from: string, to: string, today = todayIso()): Promise<EstimatedPayment[]> {
  const through = to < today ? to : today;
  if (through < from) return [];
  const loans = await db
    .select({ d: loanDetails, name: accountLabel })
    .from(loanDetails)
    .innerJoin(accounts, eq(accounts.id, loanDetails.accountId))
    .where(eq(accounts.hidden, false));
  if (loans.length === 0) return [];

  const cats = await db.select({ id: categories.id, name: categories.name, kind: categories.kind, area: categories.area, parentId: categories.parentId }).from(categories);
  const homeMortgage = cats.find((c) => c.parentId === null && c.kind === 'expense' && c.area === 'personal' && c.name === 'Mortgage & rent')?.id ?? null;
  const propertyMortgage = (propertyId: number) =>
    cats.find((c) => c.parentId === propertyId && c.kind === 'expense' && c.name === 'Mortgage')?.id ??
    cats.find((c) => c.parentId === propertyId && c.kind === 'expense' && /mortgage/i.test(c.name))?.id ??
    null;
  // Money that left your accounts around these dates, to spot payments already recorded.
  const spent = await db
    .select({ id: transactions.id, date: transactions.date, amountCents: transactions.amountCents, categoryId: transactions.categoryId })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(and(eq(transactions.excluded, false), lt(transactions.amountCents, 0), between(transactions.date, shiftDay(from, -WINDOW), shiftDay(through, WINDOW))));
  const used = new Set<number>();

  // Every payment due, for every mortgage.
  type Slot = EstimatedPayment & { principalAndInterest: number; paid: boolean };
  const slots: Slot[] = [];
  for (const { d, name } of loans) {
    const terms: LoanTerms = {
      ratePercent: d.ratePercent,
      paymentCents: d.paymentCents,
      paymentDay: d.paymentDay,
      statementBalanceCents: d.statementBalanceCents,
      statementDate: d.statementDate,
    };
    const first = firstPaymentDate(terms, today);
    const categoryId = d.propertyId === null ? homeMortgage : propertyMortgage(d.propertyId);
    for (const date of dueDates(shiftDay(from, -1), through, d.paymentDay)) {
      if (date < first) continue;
      // Paid off by then: nothing more is due.
      if (balanceOn(terms, shiftDay(date, -1)) <= 0) continue;
      slots.push({
        accountId: d.accountId,
        name,
        lender: d.lender,
        date,
        cents: d.paymentCents + d.escrowCents,
        principalAndInterest: d.paymentCents,
        area: d.propertyId === null ? 'personal' : 'rental',
        categoryId,
        paid: false,
      });
    }
  }

  // A payment already in your transactions covers that month: first the same amount (within 1%),
  // then, for a payment filed under this mortgage's own category, one within 25% (escrow changes).
  const match = (fits: (slot: Slot, t: (typeof spent)[number]) => boolean) => {
    for (const slot of slots) {
      if (slot.paid) continue;
      const lo = shiftDay(slot.date, -WINDOW);
      const hi = shiftDay(slot.date, WINDOW);
      const t = spent.find((t) => !used.has(t.id) && t.date >= lo && t.date <= hi && fits(slot, t));
      if (t) {
        used.add(t.id);
        slot.paid = true;
      }
    }
  };
  match((slot, t) => near(-t.amountCents, slot.cents, 0.01) || near(-t.amountCents, slot.principalAndInterest, 0.01));
  match(
    (slot, t) =>
      slot.categoryId !== null &&
      t.categoryId === slot.categoryId &&
      (near(-t.amountCents, slot.cents, 0.25) || near(-t.amountCents, slot.principalAndInterest, 0.25)),
  );

  return slots
    .filter((s) => !s.paid)
    .map(({ principalAndInterest: _pi, paid: _paid, ...p }) => p)
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}
