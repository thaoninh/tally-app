import { describe, expect, it } from 'vitest';
import { forecastPlans } from '@/db/schema';
import { DEFAULT_PLAN } from '@/lib/forecast';
import { forecastPlanSchema, forecastStart, getPlan, savePlan, undoPlanSave } from './forecast';
import { testDb } from './test-db';

const today = '2026-12-17';

describe('Forecast plan saving', () => {
  it('saves versions, and Undo puts back the one before', async () => {
    const db = await testDb();
    const first = await savePlan(db, { ...DEFAULT_PLAN, currentAge: 40, investReturnPct: 7.1 }, today);
    const second = await savePlan(db, DEFAULT_PLAN, today);
    expect((await getPlan(db)).currentAge).toBeNull();
    await undoPlanSave(db, second.version);
    expect(await getPlan(db)).toMatchObject({ currentAge: 40, investReturnPct: 7.1 });
    // Undoing the very first save goes back to the starting assumptions.
    await undoPlanSave(db, first.version);
    expect(await getPlan(db)).toEqual(DEFAULT_PLAN);
  });

  it('refuses Undo once the plan was saved again', async () => {
    const db = await testDb();
    const a = await savePlan(db, { ...DEFAULT_PLAN, years: 20 }, today);
    await savePlan(db, { ...DEFAULT_PLAN, years: 25 }, today);
    await expect(undoPlanSave(db, a.version)).rejects.toThrow(/saved again/);
    expect((await getPlan(db)).years).toBe(25);
  });

  it('keeps only the last 10 versions', async () => {
    const db = await testDb();
    for (let i = 1; i <= 12; i++) await savePlan(db, { ...DEFAULT_PLAN, years: i }, today);
    expect(await db.select().from(forecastPlans)).toHaveLength(10);
    expect((await getPlan(db)).years).toBe(12);
  });

  it('refuses a new event in a past year and numbers out of bounds, keeping the saved plan', async () => {
    const db = await testDb();
    await savePlan(db, { ...DEFAULT_PLAN, years: 20 }, today);
    const past = { id: 'x', label: 'Car', year: 2020, kind: 'once' as const, amountCents: -100, endYear: null };
    // In December the forecast starts next year, so this year is too early as well.
    await expect(savePlan(db, { ...DEFAULT_PLAN, events: [past] }, today)).rejects.toThrow('Car: The forecast starts in 2027, so use 2027 or later.');
    await expect(savePlan(db, { ...DEFAULT_PLAN, events: [{ ...past, year: 2026 }] }, today)).rejects.toThrow(/starts in 2027/);
    await savePlan(db, { ...DEFAULT_PLAN, years: 20, events: [{ ...past, year: 2027 }] }, '2026-06-01');
    await expect(savePlan(db, { ...DEFAULT_PLAN, investReturnPct: 71 }, today)).rejects.toThrow('Investment return must be between -50% and 30%.');
    expect((await getPlan(db)).years).toBe(20);
  });

  it('checks what the page sends', () => {
    expect(forecastPlanSchema.safeParse({ ...DEFAULT_PLAN, investReturnPct: 71 }).success).toBe(false);
    expect(forecastPlanSchema.safeParse({ ...DEFAULT_PLAN, investReturnPct: 7.1 }).success).toBe(true);
    const zero = { id: 'x', label: 'Car', year: 2028, kind: 'once', amountCents: 0, endYear: null };
    expect(forecastPlanSchema.safeParse({ ...DEFAULT_PLAN, events: [zero] }).success).toBe(false);
  });
});

describe('Forecast starting point (QA 2026-12-18 B9: the headline drifted with the same assumptions)', () => {
  it('is the same for the same data and day, and moves only when live inputs move (income turned off)', async () => {
    const { accounts, transactions } = await import('@/db/schema');
    const { listCategories } = await import('./data');
    const { createIncomeSource, setAllIncomeSources } = await import('./income');
    const { runForecast } = await import('@/lib/forecast');
    const db = await testDb();
    const categories = await listCategories(db);
    const groceries = categories.find((c) => c.name === 'Groceries' && c.parentId === null)!.id;
    const [checking] = await db.insert(accounts).values({ name: 'Checking', type: 'checking', balanceCents: 2_000_000 }).returning({ id: accounts.id });
    await db.insert(transactions).values(
      ['2026-07-10', '2026-08-10', '2026-09-10', '2026-10-10', '2026-11-10', '2026-12-10'].map((date) => ({
        accountId: checking!.id,
        date,
        amountCents: -150_000,
        name: 'Groceries',
        categoryId: groceries,
      })),
    );
    // A paycheck entered on the Income tab that never shows up in a connected account.
    await createIncomeSource(db, { name: 'Paycheck', amountCents: 400_000, frequency: 'monthly', startDate: '2026-01-01', endDate: null, categoryId: null });

    const a = await forecastStart(db, today);
    const b = await forecastStart(db, today);
    expect(b).toEqual(a);
    expect(runForecast(b, DEFAULT_PLAN)).toEqual(runForecast(a, DEFAULT_PLAN));
    expect(a.basis).toBe(
      'Starts from your balances on Dec 17, 2026 and your average month over Jun–Nov 2026 (6 months with data, including Income-tab income that is on). These change as accounts refresh or income is turned on or off, so the forecast can move without any change here.',
    );

    // Turning the paycheck off (as during the QA rerun) takes it out of the past months' averages.
    await setAllIncomeSources(db, false);
    const off = await forecastStart(db, today);
    expect(a.jobIncomeCents).toBeGreaterThan(0);
    expect(off.jobIncomeCents).toBe(0);
    expect(runForecast(off, DEFAULT_PLAN).years.at(-1)!.netWorthCents).toBeLessThan(runForecast(a, DEFAULT_PLAN).years.at(-1)!.netWorthCents);
  });
});
