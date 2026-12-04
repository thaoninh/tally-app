import { describe, expect, it } from 'vitest';
import { accounts, categories, transactions } from '@/db/schema';
import { summarize } from '@/lib/summary';
import { flows } from './data';
import { createIncomeSource, listIncomeSources, manualDeposits, setAllIncomeSources, updateIncomeSource } from './income';
import { upcomingPredictions } from './predictions';
import { testDb } from './test-db';

const today = '2026-11-19';

describe('income you enter by hand', () => {
  it('counts each deposit as job income until it is turned off or expires', async () => {
    const db = await testDb();
    const mine = await createIncomeSource(db, { name: 'My paycheck', amountCents: 325000, frequency: 'biweekly', startDate: '2026-10-02', endDate: null, categoryId: null });
    await createIncomeSource(db, { name: "Husband's paycheck", amountCents: 410000, frequency: 'monthly', startDate: '2026-09-01', endDate: '2026-12-31', categoryId: null });
    const [row] = await listIncomeSources(db);
    expect(row!.categoryName).toBe('Paycheck');
    expect(row!.area).toBe('job');

    const nov = await manualDeposits(db, '2026-11-01', '2026-11-30', today);
    // Nov 27 is still ahead.
    expect(nov.map((d) => [d.name, d.date])).toEqual([
      ["Husband's paycheck", '2026-11-01'],
      ['My paycheck', '2026-11-13'],
    ]);
    const rows = await flows(db, '2026-10-01', '2026-10-31');
    expect(summarize(rows).job).toBe(325000 * 3 + 410000);
    expect(rows.every((r) => r.fromIncome)).toBe(true);

    await updateIncomeSource(db, mine, { enabled: false });
    expect((await manualDeposits(db, '2026-11-01', '2026-11-30', today)).map((d) => d.name)).toEqual(["Husband's paycheck"]);
    await updateIncomeSource(db, mine, { enabled: true, endDate: '2026-11-10' });
    expect((await manualDeposits(db, '2026-11-01', '2026-11-30', today)).map((d) => d.name)).toEqual(["Husband's paycheck"]);
    await setAllIncomeSources(db, false);
    expect(await manualDeposits(db, '2026-11-01', '2026-11-30', today)).toEqual([]);
  });

  it('skips a deposit that already shows up in a connected account', async () => {
    const db = await testDb();
    await createIncomeSource(db, { name: 'My paycheck', amountCents: 325000, frequency: 'monthly', startDate: '2026-11-01', endDate: null, categoryId: null });
    const [checking] = await db.insert(accounts).values({ name: 'Checking', type: 'checking', balanceCents: 0 }).returning({ id: accounts.id });
    await db.insert(transactions).values({ accountId: checking!.id, date: '2026-11-03', amountCents: 325000, name: 'ACME PAYROLL' });
    expect(await manualDeposits(db, '2026-11-01', '2026-11-30', today)).toEqual([]);
  });

  it('shows coming deposits in Upcoming', async () => {
    const db = await testDb();
    const cats = await db.select().from(categories);
    const other = cats.find((c) => c.kind === 'income' && c.area === 'personal');
    await createIncomeSource(db, { name: 'Side work', amountCents: 50000, frequency: 'weekly', startDate: '2026-11-20', endDate: null, categoryId: other?.id ?? null });
    const upcoming = await upcomingPredictions(db, 7, today);
    expect(upcoming.filter((p) => p.source === 'income').map((p) => [p.label, p.date, p.amountCents])).toEqual([['Side work', '2026-11-20', 50000]]);
  });

  it('a paycheck that changed amount still covers its scheduled one, without taking another source\'s deposit', async () => {
    const db = await testDb();
    const cats = await db.select().from(categories);
    const paycheck = cats.find((c) => c.name === 'Paycheck')!;
    await createIncomeSource(db, { name: 'Alex', amountCents: 458680, frequency: 'monthly', startDate: '2026-10-15', endDate: null, categoryId: null });
    await createIncomeSource(db, { name: 'Sam', amountCents: 167333, frequency: 'monthly', startDate: '2026-10-15', endDate: null, categoryId: null });
    const [checking] = await db.insert(accounts).values({ name: 'Rewards Checking', type: 'checking', balanceCents: 0 }).returning({ id: accounts.id });
    const [chase] = await db.insert(accounts).values({ name: 'Chase', type: 'checking', balanceCents: 0 }).returning({ id: accounts.id });
    await db.insert(transactions).values([
      // October: both exact, in Rewards Checking (so that's where these paychecks land).
      { accountId: checking!.id, date: '2026-10-15', amountCents: 458680, name: 'PAYROLL', categoryId: paycheck.id },
      { accountId: checking!.id, date: '2026-10-15', amountCents: 167333, name: 'PAYROLL', categoryId: paycheck.id },
      // November: Sam's went up.
      { accountId: checking!.id, date: '2026-11-13', amountCents: 458680, name: 'PAYROLL', categoryId: paycheck.id },
      { accountId: checking!.id, date: '2026-11-13', amountCents: 205213, name: 'PAYROLL', categoryId: paycheck.id },
      // Another paycheck at another bank, close in amount: never stands in for Sam's.
      { accountId: chase!.id, date: '2026-12-15', amountCents: 200000, name: 'PAYROLL', categoryId: paycheck.id },
    ]);
    expect(await manualDeposits(db, '2026-10-01', '2026-11-30', today)).toEqual([]);
    expect((await manualDeposits(db, '2026-12-01', '2026-12-31', '2026-12-31')).map((d) => d.name).sort()).toEqual(['Alex', 'Sam']);
  });
});
