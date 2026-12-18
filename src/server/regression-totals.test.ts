import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accounts, categories, transactions } from '@/db/schema';
import { todayIso } from '@/lib/format';
import { monthPeriod } from '@/lib/periods';
import { parseReportQuery, summarizeReport } from '@/lib/report';
import { summarize } from '@/lib/summary';
import { flows, listTransactions } from './data';
import { createIncomeSource } from './income';
import { addManualTransaction, CASH_CHOICE, deleteManualTransaction, updateManualTransaction } from './manual-transactions';
import { updateTransaction } from './mutations';
import { loadReport } from './report-view';
import { addManualAccount } from './statement-import';
import { testDb } from './test-db';

/**
 * Regression guards for what QA re-checks by hand every round (QA 2026-12-18, D1/D2): a hand entry
 * moves Cash flow, Home and the Reports summary by exactly its amount and back, and a seeded
 * December adds up to the cent the same way on each of them.
 *
 * Estimated deposits (Income tab) and mortgage payments are counted only up to today, so the clock
 * is pinned (Date only; PGlite's timers keep running).
 */
function pinToday(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 20:00 UTC is midday the same calendar day in the household's time zone.
  vi.setSystemTime(new Date(`${iso}T20:00:00Z`));
}

const DEC = { from: '2026-12-01', to: '2026-12-31' };

async function categoryIds(db: Awaited<ReturnType<typeof testDb>>) {
  const cats = await db.select().from(categories);
  const top = (name: string) => cats.find((c) => c.name === name && c.parentId === null)!.id;
  return {
    paycheck: top('Paycheck'),
    bonus: top('Bonus'),
    business: top('Business income'),
    statementCredit: top('Statement credit'),
    groceries: top('Groceries'),
    restaurants: top('Restaurants'),
    transfer: top('Transfer'),
    cardPayment: top('Credit card payment'),
  };
}

/** The month figures each page shows for one range, worked out the way each page does it. */
async function figures(db: Awaited<ReturnType<typeof testDb>>, range = DEC) {
  const today = todayIso();
  // Cash flow: flows() for the period, summarize().
  const cash = summarize(await flows(db, range.from, range.to));
  // Home: this month's flows(), summarize().
  const month = monthPeriod(today.slice(0, 7));
  const home = summarize(await flows(db, month.from, month.to));
  // Reports → Summary card: the custom range, filters applied, summarizeReport().
  const report = summarizeReport((await loadReport(db, parseReportQuery({ range: 'custom', from: range.from, to: range.to }, today))).filtered);
  return {
    cash: { income: cash.income, spending: cash.spending, net: cash.net },
    home: { income: home.income, spending: home.spending, net: home.net },
    report: { income: report.income, spending: report.spending, net: report.net },
  };
}

const shift = (f: { income: number; spending: number; net: number }, income: number, spending: number) => ({
  income: f.income + income,
  spending: f.spending + spending,
  net: f.net + income - spending,
});
const all = (f: Awaited<ReturnType<typeof figures>>, income: number, spending: number) => ({
  cash: shift(f.cash, income, spending),
  home: shift(f.home, income, spending),
  report: shift(f.report, income, spending),
});

describe('a hand entry moves every total by exactly its amount (QA regression)', () => {
  beforeEach(() => pinToday('2026-12-20'));
  afterEach(() => vi.useRealTimers());

  async function setup() {
    const db = await testDb();
    const ids = await categoryIds(db);
    const checking = await addManualAccount(db, { name: 'Rewards Checking', institutionName: 'Bank', mask: '1111', type: 'checking' });
    const [card] = await db.insert(accounts).values({ name: 'Card', type: 'credit_card' }).returning({ id: accounts.id });
    // Some December activity already there, so the totals don't start at zero.
    await db.insert(transactions).values([
      { accountId: card!.id, date: '2026-12-03', amountCents: -12_345, name: 'HEB', categoryId: ids.groceries },
      { accountId: checking, date: '2026-12-05', amountCents: 312_500, name: 'PAYROLL', categoryId: ids.paycheck },
      { accountId: card!.id, date: '2026-12-06', amountCents: -4_99, name: 'Unfiled' },
    ]);
    return { db, ids, checking };
  }

  it('starts with every page agreeing', async () => {
    const { db } = await setup();
    const f = await figures(db);
    expect(f.cash).toEqual({ income: 312_500, spending: 12_844, net: 299_656 });
    expect(f.home).toEqual(f.cash);
    expect(f.report).toEqual(f.cash);
  });

  it('add, edit (amount, then direction), delete: each step moves Cash flow, Home and Reports by the same cents', async () => {
    const { db, ids, checking } = await setup();
    const before = await figures(db);

    const id = await addManualTransaction(db, { kind: 'expense', amountCents: 2_550, date: '2026-12-10', description: 'Farmers market', accountId: checking, categoryId: ids.groceries });
    expect(await figures(db)).toEqual(all(before, 0, 2_550));
    // The Cash flow drill-down lists it as entered, for the same amount.
    let drill = await listTransactions(db, { flow: { area: 'personal', kind: 'expense' }, ...DEC });
    expect(drill.find((r) => r.id === id)).toMatchObject({ amountCents: -2_550, source: 'manual' });

    // $25.50 → $43.21: totals move by the difference only.
    await updateManualTransaction(db, id, { kind: 'expense', amountCents: 4_321, date: '2026-12-10', description: 'Farmers market', accountId: checking, categoryId: ids.groceries });
    expect(await figures(db)).toEqual(all(before, 0, 4_321));

    // Turned into money in: off spending, onto income.
    await updateManualTransaction(db, id, { kind: 'income', amountCents: 1_001, date: '2026-12-10', description: 'Market refund', accountId: checking, categoryId: null });
    expect(await figures(db)).toEqual(all(before, 1_001, 0));

    // Moved to November: December is back where it started.
    await updateManualTransaction(db, id, { kind: 'income', amountCents: 1_001, date: '2026-11-30', description: 'Market refund', accountId: checking, categoryId: null });
    expect(await figures(db)).toEqual(before);

    await updateManualTransaction(db, id, { kind: 'expense', amountCents: 2_550, date: '2026-12-10', description: 'Farmers market', accountId: CASH_CHOICE, categoryId: ids.groceries });
    expect(await figures(db)).toEqual(all(before, 0, 2_550));

    await deleteManualTransaction(db, id);
    expect(await figures(db)).toEqual(before);
    drill = await listTransactions(db, { flow: { area: 'personal', kind: 'expense' }, ...DEC });
    expect(drill.some((r) => r.id === id)).toBe(false);
  });

  it('leaving it out takes it off every total, and putting it back adds it again', async () => {
    const { db, checking } = await setup();
    const before = await figures(db);
    const id = await addManualTransaction(db, { kind: 'income', amountCents: 50_000, date: '2026-12-15', description: 'Gift', accountId: checking, categoryId: null });
    expect(await figures(db)).toEqual(all(before, 50_000, 0));

    await updateTransaction(db, id, { excluded: true });
    expect(await figures(db)).toEqual(before);
    const drill = await listTransactions(db, { flow: { area: 'personal', kind: 'income' }, ...DEC });
    expect(drill.some((r) => r.id === id)).toBe(false);

    await updateTransaction(db, id, { excluded: false });
    expect(await figures(db)).toEqual(all(before, 50_000, 0));

    // A bank row left out works the same way.
    const [bank] = await db.select({ id: transactions.id }).from(transactions).where(eq(transactions.name, 'HEB'));
    await updateTransaction(db, bank!.id, { excluded: true });
    expect(await figures(db)).toEqual(all(before, 50_000, -12_345));
  });
});

describe('a seeded December adds up to the cent (QA regression, D2)', () => {
  // Early January: every December estimate is in the past, so all of them count.
  beforeEach(() => pinToday('2027-01-05'));
  afterEach(() => vi.useRealTimers());

  async function seedDecember() {
    const db = await testDb();
    const ids = await categoryIds(db);
    const checking = await addManualAccount(db, { name: 'Rewards Checking', institutionName: 'Bank', mask: '2222', type: 'checking' });
    const [savings] = await db.insert(accounts).values({ name: 'Savings', type: 'savings' }).returning({ id: accounts.id });
    const [card] = await db.insert(accounts).values({ name: 'Card', type: 'credit_card' }).returning({ id: accounts.id });
    const [old] = await db.insert(accounts).values({ name: 'Old card', type: 'credit_card', hidden: true }).returning({ id: accounts.id });

    // Paycheck every 2 weeks from Nov 27: Dec 11 and Dec 25. The Dec 11 one arrived in the bank.
    await createIncomeSource(db, { name: 'Paycheck', amountCents: 250_000, frequency: 'biweekly', startDate: '2026-11-27', endDate: null, categoryId: ids.paycheck });
    // A side gig monthly on the 5th, never seen in a bank.
    await createIncomeSource(db, { name: 'Side gig', amountCents: 40_000, frequency: 'monthly', startDate: '2026-10-05', endDate: null, categoryId: ids.business });
    // A source turned off counts nothing.
    await createIncomeSource(db, { name: 'Old job', amountCents: 999_999, frequency: 'weekly', startDate: '2026-01-02', endDate: null, categoryId: ids.paycheck, enabled: false });

    await db.insert(transactions).values([
      { accountId: checking, date: '2026-12-11', amountCents: 250_000, name: 'PAYROLL', categoryId: ids.paycheck },
      { accountId: card!.id, date: '2026-12-03', amountCents: -12_345, name: 'HEB', categoryId: ids.groceries },
      { accountId: card!.id, date: '2026-12-08', amountCents: -6_789, name: 'Taqueria', categoryId: ids.restaurants },
      // A refund lowers spending in its category.
      { accountId: card!.id, date: '2026-12-10', amountCents: 2_000, name: 'HEB refund', categoryId: ids.groceries },
      // Unfiled money out counts as personal spending.
      { accountId: card!.id, date: '2026-12-14', amountCents: -999, name: 'Unknown' },
      // Transfers and card payments move money between your own accounts: neither side counts.
      { accountId: checking, date: '2026-12-12', amountCents: -100_000, name: 'To savings', categoryId: ids.transfer },
      { accountId: savings!.id, date: '2026-12-12', amountCents: 100_000, name: 'From checking', categoryId: ids.transfer },
      { accountId: checking, date: '2026-12-20', amountCents: -50_000, name: 'Card payment', categoryId: ids.cardPayment },
      { accountId: card!.id, date: '2026-12-20', amountCents: 50_000, name: 'Payment thank you', categoryId: ids.cardPayment },
      // Card benefits are income.
      { accountId: card!.id, date: '2026-12-18', amountCents: 30_000, name: 'Travel credit', categoryId: ids.statementCredit },
      // Left out, hidden account, and outside the month: none count.
      { accountId: card!.id, date: '2026-12-19', amountCents: -77_777, name: 'Left out', excluded: true },
      { accountId: old!.id, date: '2026-12-19', amountCents: -88_888, name: 'Hidden' },
      { accountId: card!.id, date: '2026-11-30', amountCents: -11_111, name: 'November' },
      { accountId: card!.id, date: '2027-01-01', amountCents: -22_222, name: 'January' },
    ]);
    // Entered by hand: a bonus into checking and a cash purchase.
    await addManualTransaction(db, { kind: 'income', amountCents: 123_456, date: '2026-12-15', description: 'Year-end bonus', accountId: checking, categoryId: ids.bonus });
    await addManualTransaction(db, { kind: 'expense', amountCents: 2_550, date: '2026-12-21', description: 'Farmers market', accountId: CASH_CHOICE, categoryId: ids.groceries });
    return db;
  }

  // Job: 2,500.00 bank (covers the Dec 11 estimate) + 2,500.00 estimated Dec 25 + 1,234.56 bonus.
  const JOB = 250_000 + 250_000 + 123_456;
  const BUSINESS = 40_000;
  const BENEFITS = 30_000;
  const INCOME = JOB + BUSINESS + BENEFITS; // 6,934.56
  // 123.45 + 67.89 − 20.00 + 9.99 + 25.50
  const SPENDING = 12_345 + 6_789 - 2_000 + 999 + 2_550; // 206.83

  it('Cash flow: income, spending and left over by area', async () => {
    const db = await seedDecember();
    const s = summarize(await flows(db, DEC.from, DEC.to));
    expect(s).toMatchObject({
      income: INCOME,
      spending: SPENDING,
      net: INCOME - SPENDING,
      job: JOB,
      businessIncome: BUSINESS,
      benefits: BENEFITS,
      otherIncome: 0,
      personal: SPENDING,
      business: 0,
      rentalIncome: 0,
      rentalCosts: 0,
    });
    expect(s.income).toBe(693_456);
    expect(s.spending).toBe(20_683);
    expect(s.net).toBe(672_773);
  });

  it('Reports summary for December says the same income, spending and net', async () => {
    const db = await seedDecember();
    const { filtered } = await loadReport(db, parseReportQuery({ range: 'custom', from: DEC.from, to: DEC.to }, todayIso()));
    const r = summarizeReport(filtered);
    expect({ income: r.income, spending: r.spending, net: r.net }).toEqual({ income: INCOME, spending: SPENDING, net: INCOME - SPENDING });
    // Estimates are labelled: the Dec 25 paycheck and the Dec 5 side gig, not the Dec 11 one the bank had.
    expect(filtered.filter((x) => x.source === 'estimate').map((x) => [x.date, x.cents])).toEqual([
      ['2026-12-05', 40_000],
      ['2026-12-25', 250_000],
    ].sort());
    // "Last month" on Jan 5 is December too.
    const last = summarizeReport((await loadReport(db, parseReportQuery({ range: 'last_month' }, todayIso()))).filtered);
    expect(last.net).toBe(INCOME - SPENDING);
  });

  it('Reports and Cash flow agree on other ranges too (two months, part of a month)', async () => {
    const db = await seedDecember();
    for (const range of [
      { from: '2026-11-01', to: '2026-12-31' },
      { from: '2026-12-10', to: '2026-12-20' },
      { from: '2026-12-01', to: '2027-01-05' },
    ]) {
      const s = summarize(await flows(db, range.from, range.to));
      const r = summarizeReport((await loadReport(db, parseReportQuery({ range: 'custom', ...range }, todayIso()))).filtered);
      expect({ range, income: r.income, spending: r.spending, net: r.net }).toEqual({ range, income: s.income, spending: s.spending, net: s.net });
    }
    // Dec 10–20: the Dec 11 payroll, the bonus and the travel credit in; the HEB refund and the unfiled charge out.
    const mid = summarize(await flows(db, '2026-12-10', '2026-12-20'));
    expect(mid).toMatchObject({ income: 250_000 + 123_456 + 30_000, spending: -2_000 + 999 });
  });
});
