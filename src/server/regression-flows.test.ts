import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, categories, incomeSources, rules, transactions } from '@/db/schema';
import { backupJson, transactionsCsv } from '@/lib/export';
import { DEFAULT_PLAN, planChanges, readPlanNumber, type ForecastPlan } from '@/lib/forecast';
import { reviewCount } from './data';
import { loadExport } from './export';
import { getPlan, savePlan, undoPlanSave } from './forecast';
import { createMortgage } from './loans';
import { addManualTransaction, CASH_CHOICE, deleteManualTransaction } from './manual-transactions';
import { setTransactionCategory, setTransactionsCategory } from './mutations';
import { testDb } from './test-db';

/**
 * Regression guards for flows QA re-checks by hand each round (QA 2026-12-18, D1): the Forecast
 * plan's decimals and Start over + Undo, the export's row counts and fields, and the Review badge.
 * Existing coverage these build on: forecast.test.ts (versions, Undo, limits), lib/forecast.test.ts
 * (readPlanNumber, planChanges), export.test.ts (no secrets), lib/export.test.ts (cell format).
 */

type Db = Awaited<ReturnType<typeof testDb>>;
const TODAY = '2026-12-17';

describe('Forecast: decimals survive save/load; Start over then Undo brings the plan back', () => {
  const typed = (key: Parameters<typeof readPlanNumber>[0], text: string) => {
    const r = readPlanNumber(key, text);
    expect(r.error).toBeNull();
    return r.value!;
  };

  it('7.1 stays 7.1 (not 71, not 7.1000001) after saving and reading back', async () => {
    const db = await testDb();
    const plan: ForecastPlan = {
      ...DEFAULT_PLAN,
      currentAge: typed('currentAge', '41'),
      investReturnPct: typed('investReturnPct', '7.1'),
      homeGrowthPct: typed('homeGrowthPct', '3.3'),
      raisePct: typed('raisePct', '0.1'),
      inflationPct: typed('inflationPct', '2.9%'),
      retireSpendingPct: typed('retireSpendingPct', '82.5'),
      spendingCents: 612_345,
      events: [{ id: 'car', label: 'New car', year: 2028, kind: 'once', amountCents: -3_500_000, endYear: null }],
    };
    await savePlan(db, plan, TODAY);
    const loaded = await getPlan(db);
    expect(loaded).toEqual(plan);
    expect(loaded.investReturnPct).toBe(7.1);
    expect(loaded.raisePct).toBe(0.1);
    // Nothing reads as changed, so the page shows no "unsaved changes".
    expect(planChanges(plan, loaded)).toEqual([]);
    // Saving the loaded plan again (no edits) keeps it the same.
    await savePlan(db, loaded, TODAY);
    expect(await getPlan(db)).toEqual(plan);
  });

  it('Start over lists what changes; saving it and then Undo restores the saved plan exactly', async () => {
    const db = await testDb();
    const mine: ForecastPlan = {
      ...DEFAULT_PLAN,
      currentAge: 41,
      investReturnPct: 7.1,
      inflationPct: 2.9,
      events: [{ id: 'car', label: 'New car', year: 2028, kind: 'once', amountCents: -3_500_000, endYear: null }],
    };
    await savePlan(db, mine, TODAY);
    const saved = await getPlan(db);

    // The confirm before starting over (and before saving it) lists exactly the differences.
    expect(planChanges(saved, DEFAULT_PLAN)).toEqual([
      'Your age 41 → blank',
      `Investment return 7.1% → ${DEFAULT_PLAN.investReturnPct}%`,
      `Spending rises 2.9% → ${DEFAULT_PLAN.inflationPct}%`,
      'Removed: New car (2028)',
    ]);

    const startedOver = await savePlan(db, DEFAULT_PLAN, TODAY);
    expect(await getPlan(db)).toEqual(DEFAULT_PLAN);
    await undoPlanSave(db, startedOver.version);
    const back = await getPlan(db);
    expect(back).toEqual(mine);
    expect(planChanges(saved, back)).toEqual([]);
  });
});

/** Splits CSV text into records, respecting quoted cells that hold commas or line breaks. */
function csvRecords(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && body[i + 1] === '\n') {
      row.push(cell);
      out.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += ch;
  }
  if (cell || row.length) out.push([...row, cell]);
  return out;
}

const count = async (db: Db, table: typeof transactions | typeof accounts | typeof categories | typeof rules | typeof incomeSources) =>
  (await db.select({ n: sql<number>`count(*)::int` }).from(table))[0]!.n;

describe('Export: one CSV row and one JSON row per transaction, named fields only', () => {
  async function seed() {
    const db = await testDb();
    const cats = await db.select().from(categories);
    const id = (name: string) => cats.find((c) => c.name === name && c.parentId === null)!.id;
    const [card] = await db.insert(accounts).values({ name: 'Card', type: 'credit_card', mask: '4321', institutionName: 'Bank' }).returning({ id: accounts.id });
    const [hidden] = await db.insert(accounts).values({ name: 'Old card', type: 'credit_card', hidden: true }).returning({ id: accounts.id });
    await db.insert(transactions).values([
      { accountId: card!.id, date: '2026-12-01', amountCents: -1_999, name: 'HEB', categoryId: id('Groceries') },
      // Every kind of row is exported, counted or not.
      { accountId: card!.id, date: '2026-12-02', amountCents: -50_000, name: 'Payment', categoryId: id('Credit card payment') },
      { accountId: card!.id, date: '2026-12-03', amountCents: -900, name: 'Left out', excluded: true },
      { accountId: card!.id, date: '2026-12-04', amountCents: -100, name: 'Pending', pending: true },
      { accountId: hidden!.id, date: '2026-12-05', amountCents: -300, name: 'Hidden account' },
      // A cell with a comma, a quote and a line break is still one record.
      { accountId: card!.id, date: '2026-12-06', amountCents: -1, name: 'Odd, "name"', notes: 'line one\r\nline two' },
      { accountId: card!.id, date: '2026-12-06', amountCents: 2_000, name: 'Report row', source: 'report', importId: 'r1' },
    ]);
    await addManualTransaction(db, { kind: 'expense', amountCents: 2_550, date: '2026-12-07', description: 'Farmers market', accountId: CASH_CHOICE, categoryId: null });
    const gone = await addManualTransaction(db, { kind: 'expense', amountCents: 100, date: '2026-12-07', description: 'Deleted', accountId: CASH_CHOICE, categoryId: null });
    await deleteManualTransaction(db, gone);
    await db.insert(rules).values({ match: 'heb', categoryId: id('Groceries') });
    await db.insert(incomeSources).values({ name: 'Paycheck', amountCents: 400_000, frequency: 'biweekly', startDate: '2026-01-02' });
    await createMortgage(db, {
      name: 'Home mortgage', lender: null, ratePercent: 6, paymentCents: 150_000, escrowCents: 0, paymentDay: 1,
      balanceCents: 30_000_000, balanceDate: '2026-09-15', propertyId: null,
    });
    return db;
  }

  it('the CSV has a header plus exactly one record per transaction in the table', async () => {
    const db = await seed();
    const data = await loadExport(db);
    const records = csvRecords(transactionsCsv(data));
    const total = await count(db, transactions);
    expect(total).toBe(8);
    expect(records).toHaveLength(1 + total);
    expect(records[0]).toEqual(['Date', 'Account', 'Description', 'Merchant', 'Category', 'Amount', 'Pending', 'Source', 'Left out of totals', 'Notes']);
    expect(records.every((r) => r.length === 10)).toBe(true);
    // The amounts add up to the table's, to the cent.
    const [{ sum }] = (await db.select({ sum: sql<number>`sum(amount_cents)::int` }).from(transactions)) as [{ sum: number }];
    // "-19.99" → -1999, read from the digits.
    const csvCents = records.slice(1).reduce((s, r) => s + Number(r[5]!.replace('.', '')), 0);
    expect(csvCents).toBe(sum);
    expect(records.find((r) => r[2] === 'Odd, "name"')![9]).toBe('line one\r\nline two');
    expect(records.some((r) => r[2] === 'Deleted')).toBe(false);
  });

  it('the JSON has every row of each table, with the named fields only', async () => {
    const db = await seed();
    const json = JSON.parse(backupJson(await loadExport(db), { appName: 'Tally', exportedAt: '2026-12-17T00:00:00.000Z' }));
    expect(json.transactions).toHaveLength(await count(db, transactions));
    expect(json.accounts).toHaveLength(await count(db, accounts));
    expect(json.categories).toHaveLength(await count(db, categories));
    expect(json.rules).toHaveLength(await count(db, rules));
    expect(json.incomeSources).toHaveLength(await count(db, incomeSources));
    expect(json.mortgages).toHaveLength(1);
    expect(json.manualEntries).toHaveLength(1);
    const keys = (rows: object[]) => [...new Set(rows.flatMap((r) => Object.keys(r).join(',')))];
    expect(keys(json.transactions)).toEqual(['id,accountId,date,amountCents,name,merchant,categoryId,notes,pending,excluded,recurring,fixedCost,source']);
    expect(keys(json.accounts)).toEqual(['id,name,nickname,officialName,mask,type,subtype,institutionName,balanceCents,availableCents,limitCents,hidden,connected']);
    expect(keys(json.categories)).toEqual(['id,name,kind,area,emoji,parentId']);
    expect(keys(json.rules)).toEqual(['id,match,accountId,categoryId']);
    expect(keys(json.incomeSources)).toEqual(['id,name,amountCents,frequency,startDate,endDate,categoryId,enabled']);
    expect(keys(json.mortgages)).toEqual(['accountId,lender,ratePercent,paymentCents,escrowCents,paymentDay,statementBalanceCents,statementDate,propertyId,homeAccountId']);
    expect(Object.keys(json)).toEqual(['app', 'exportedAt', 'format', 'notes', 'accounts', 'categories', 'rules', 'incomeSources', 'mortgages', 'forecastPlan', 'transactions', 'manualEntries']);
  });
});

describe('Review badge: down after filing, back up after undoing it', () => {
  it('counts unfiled rows on visible accounts, one at a time and with "All from …"', async () => {
    const db = await testDb();
    const cats = await db.select().from(categories);
    const coffee = cats.find((c) => c.name === 'Coffee' && c.parentId === null)!.id;
    const [card] = await db.insert(accounts).values({ name: 'Card', type: 'credit_card' }).returning({ id: accounts.id });
    const [hidden] = await db.insert(accounts).values({ name: 'Old', type: 'credit_card', hidden: true }).returning({ id: accounts.id });
    const [a, b, c] = await db
      .insert(transactions)
      .values([
        { accountId: card!.id, date: '2026-12-01', amountCents: -500, name: 'BLUE BOTTLE 1', merchant: 'Blue Bottle' },
        { accountId: card!.id, date: '2026-12-02', amountCents: -600, name: 'BLUE BOTTLE 2', merchant: 'Blue Bottle' },
        { accountId: card!.id, date: '2026-12-03', amountCents: -700, name: 'LUNCH' },
        { accountId: hidden!.id, date: '2026-12-03', amountCents: -800, name: 'HIDDEN' },
      ])
      .returning({ id: transactions.id });
    expect(await reviewCount(db)).toBe(3);

    // One tap, no rule: only that one leaves Review.
    await setTransactionCategory(db, a!.id, coffee, false);
    expect(await reviewCount(db)).toBe(2);
    expect(await db.select().from(rules)).toEqual([]);
    // Undo (back to no category) puts it back.
    await setTransactionCategory(db, a!.id, null, false);
    expect(await reviewCount(db)).toBe(3);

    // "All from Blue Bottle" files both, and a rule remembers it.
    const r = await setTransactionCategory(db, a!.id, coffee, true);
    expect(r.alsoUpdated).toBe(1);
    expect(await reviewCount(db)).toBe(1);
    await setTransactionsCategory(db, [a!.id, b!.id], null);
    expect(await reviewCount(db)).toBe(3);

    // Filing several at once, then undoing them.
    expect(await setTransactionsCategory(db, [a!.id, b!.id, c!.id], coffee)).toBe(3);
    expect(await reviewCount(db)).toBe(0);
    await setTransactionsCategory(db, [c!.id], null);
    expect(await reviewCount(db)).toBe(1);
  });
});
