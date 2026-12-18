import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accounts, categories, incomeSources, transactions, user } from '@/db/schema';
import { summarize } from '@/lib/summary';
import { flows } from './data';
import { askTally, confirmTally, undoTally, type Reader } from './assistant';
import { createFakePlaid, tx } from './fake-plaid';
import { createIncomeSource, listIncomeSources, manualDeposits, setAllIncomeSources, setIncomeSourceEnabled, updateIncomeSource } from './income';
import { setFeatures } from './mutations';
import { syncAllAndNotify } from './notify';
import { connectItem } from './sync';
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

    await setIncomeSourceEnabled(db, mine, false, null);
    expect((await manualDeposits(db, '2026-11-01', '2026-11-30', today)).map((d) => d.name)).toEqual(["Husband's paycheck"]);
    await setIncomeSourceEnabled(db, mine, true, null);
    await updateIncomeSource(db, mine, { endDate: '2026-11-10' });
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

/** QA 2026-12-18: both paychecks ended up off on staging. Only a person's switch may change `enabled`. */
describe('income on/off switches', () => {
  afterEach(() => vi.unstubAllEnvs());
  const twoPaychecks = async () => {
    const db = await testDb();
    await db.insert(user).values([
      { id: 'A', name: 'Pat Example', email: 'a@x.test' },
      { id: 'B', name: 'Sam', email: 'b@x.test' },
    ]);
    const a = await createIncomeSource(db, { name: 'My paycheck', amountCents: 325000, frequency: 'biweekly', startDate: '2026-10-02', endDate: null, categoryId: null });
    const b = await createIncomeSource(db, { name: 'Second paycheck', amountCents: 200000, frequency: 'semimonthly', startDate: '2026-10-15', endDate: null, categoryId: null });
    return { db, a, b };
  };
  const enabledOf = async (db: Awaited<ReturnType<typeof testDb>>) => (await listIncomeSources(db)).map((s) => [s.name, s.enabled]);

  it('stay as they were through a Refresh (sync with Plaid)', async () => {
    const { db, a } = await twoPaychecks();
    await setIncomeSourceEnabled(db, a, false, 'A');
    const fake = createFakePlaid();
    fake.add(tx({ transaction_id: 't_pay', amount: -3250, date: '2026-11-13', name: 'ACME PAYROLL' }));
    await connectItem(db, fake.port, 'public-bank', 'banking', { today, now: new Date(`${today}T12:00:00Z`) });
    fake.add(tx({ transaction_id: 't_more', amount: 12.5, date: '2026-11-18', name: 'COFFEE' }));
    await syncAllAndNotify(db, fake.port);
    await syncAllAndNotify(db, fake.port);
    expect(await enabledOf(db)).toEqual([
      ['My paycheck', false],
      ['Second paycheck', true],
    ]);
  });

  it('never change when the source is edited, from the Edit sheet or the Ends box', async () => {
    const { db, a, b } = await twoPaychecks();
    await setIncomeSourceEnabled(db, b, false, 'A');
    // The Edit sheet sends every field; an `enabled` sent along (old clients, Zod's optional field) is ignored.
    await updateIncomeSource(db, a, { name: 'My paycheck', amountCents: 330000, frequency: 'biweekly', startDate: '2026-10-02', endDate: null, categoryId: null, enabled: false });
    await updateIncomeSource(db, b, { name: 'Second paycheck', amountCents: 200000, frequency: 'semimonthly', startDate: '2026-10-15', endDate: '2027-06-30', categoryId: null, enabled: true });
    await updateIncomeSource(db, a, { endDate: null });
    expect(await enabledOf(db)).toEqual([
      ['My paycheck', true],
      ['Second paycheck', false],
    ]);
    const [rowA] = await listIncomeSources(db);
    expect(rowA!.amountCents).toBe(330000);
    expect(rowA!.enabledChangedAt).toBeNull();
  });

  it('note who turned a source on or off and when, only when it really changed', async () => {
    const { db, a } = await twoPaychecks();
    expect(await setIncomeSourceEnabled(db, a, true, 'A')).toBe(false);
    expect((await listIncomeSources(db))[0]).toMatchObject({ enabledChangedAt: null, enabledChangedBy: null });
    expect(await setIncomeSourceEnabled(db, a, false, 'B')).toBe(true);
    const [row] = await listIncomeSources(db);
    expect(row).toMatchObject({ enabled: false, enabledChangedBy: 'B', enabledChangedByName: 'Sam' });
    expect(row!.enabledChangedAt).toBeInstanceOf(Date);
  });

  it('Turn all off changes only the ones that are on, and says how many', async () => {
    const { db, b } = await twoPaychecks();
    await setIncomeSourceEnabled(db, b, false, 'B');
    const [before] = await db.select().from(incomeSources).where(eq(incomeSources.id, b));
    expect(await setAllIncomeSources(db, false, 'A')).toBe(1);
    const rows = await listIncomeSources(db);
    expect(rows.map((r) => [r.enabled, r.enabledChangedBy])).toEqual([
      [false, 'A'],
      // Already off: still shows who turned it off before.
      [false, 'B'],
    ]);
    expect(rows[1]!.enabledChangedAt).toEqual(before!.enabledChangedAt);
    expect(await setAllIncomeSources(db, true, 'B')).toBe(2);
    expect(await enabledOf(db)).toEqual([
      ['My paycheck', true],
      ['Second paycheck', true],
    ]);
  });

  it("Ask Tally's Undo puts back only what its change touched, never an old on/off", async () => {
    const { db, a } = await twoPaychecks();
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    await setFeatures(db, 'A', ['assistant']);
    await setIncomeSourceEnabled(db, a, false, 'A');
    const gemini = (...actions: Record<string, unknown>[]): Reader => async () => ({ actions });
    const now = new Date(`${today}T18:00:00Z`);
    // Renamed while it was off…
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'editIncomeSource', source: 'my paycheck', name: 'Main paycheck' }), today, now);
    await confirmTally(db, 'A', card!.requestId, {}, today);
    // …then turned back on with the switch. Undoing the rename used to switch it off again.
    await setIncomeSourceEnabled(db, a, true, 'B');
    await undoTally(db, 'A', card!.requestId, today);
    expect((await listIncomeSources(db))[0]).toMatchObject({ name: 'My paycheck', enabled: true, enabledChangedBy: 'B' });
  });

  it('Ask Tally pausing is recorded as that person, and its Undo turns it back on', async () => {
    const { db } = await twoPaychecks();
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    await setFeatures(db, 'A', ['assistant']);
    const gemini = (...actions: Record<string, unknown>[]): Reader => async () => ({ actions });
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'editIncomeSource', source: 'second paycheck', enabled: false }), today, new Date(`${today}T18:00:00Z`));
    await confirmTally(db, 'A', card!.requestId, {}, today);
    expect((await listIncomeSources(db))[1]).toMatchObject({ enabled: false, enabledChangedBy: 'A', enabledChangedByName: 'Pat Example' });
    await undoTally(db, 'A', card!.requestId, today);
    expect(await enabledOf(db)).toEqual([
      ['My paycheck', true],
      ['Second paycheck', true],
    ]);
  });
});
