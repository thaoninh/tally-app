import { describe, expect, it } from 'vitest';
import { accounts, transactions } from '@/db/schema';
import { upcomingTotals } from '@/lib/upcoming';
import { toolNamed, type AgentCtx } from './agent/tools';
import { weekAheadNotice } from './notify';
import {
  addExpectedItem,
  deleteExpectedItem,
  markPredictionPaid,
  predictionDetail,
  restoreExpectedItem,
  stopPrediction,
  unmarkPredictionPaid,
  upcomingPredictions,
} from './predictions';
import { testDb } from './test-db';

const TODAY = '2026-12-17';

async function setup() {
  const db = await testDb();
  const [checking] = await db.insert(accounts).values({ name: 'Checking', type: 'checking' }).returning({ id: accounts.id });
  // Netflix every month on the 20th.
  await db.insert(transactions).values(
    ['2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20'].map((date) => ({ accountId: checking!.id, date, amountCents: -1549, name: 'NETFLIX.COM', merchant: 'Netflix' })),
  );
  return db;
}

describe('Upcoming: bills you add and payments marked paid (QA 2026-12-17 #20)', () => {
  it('adds a bill and income to the list and its totals, on every page that totals them', async () => {
    const db = await setup();
    expect((await upcomingPredictions(db, 7, TODAY)).map((p) => p.label)).toEqual(['Netflix']);
    await addExpectedItem(db, { label: 'Water bill', amountCents: -8000, date: '2026-12-19', repeat: 'none' }, null, TODAY);
    await addExpectedItem(db, { label: 'Bonus', amountCents: 250000, date: '2026-12-22', repeat: 'none' }, null, TODAY);
    await addExpectedItem(db, { label: 'Daycare', amountCents: -120000, date: '2026-12-21', repeat: 'monthly' }, null, TODAY);
    const week = await upcomingPredictions(db, 7, TODAY);
    expect(week.map((p) => [p.date, p.label, p.amountCents, p.source])).toEqual([
      ['2026-12-19', 'Water bill', -8000, 'expected'],
      ['2026-12-20', 'Netflix', -1549, 'history'],
      ['2026-12-21', 'Daycare', -120000, 'expected'],
      ['2026-12-22', 'Bonus', 250000, 'expected'],
    ]);
    expect(upcomingTotals(week)).toEqual({ outCents: 8000 + 1549 + 120000, inCents: 250000 });
    // Monthly: next month too.
    expect((await upcomingPredictions(db, 40, TODAY)).filter((p) => p.label === 'Daycare').map((p) => p.date)).toEqual(['2026-12-21', '2027-01-21']);

    // The Sunday notification and the agent say the same totals.
    expect(weekAheadNotice(week, TODAY)!.title).toBe('This week: 4 expected transactions ($1,295.49 out, $2,500.00 in)');
    const ctx = { db, today: TODAY } as unknown as AgentCtx;
    const agent = await toolNamed('upcoming')!.run(ctx, { days: 7 });
    expect(agent.panel).toMatchObject({ outCents: 129549, inCents: 250000 });
  });

  it('marks one paid, leaving it out of the totals, and Undo brings it back', async () => {
    const db = await setup();
    await addExpectedItem(db, { label: 'Daycare', amountCents: -120000, date: '2026-12-21', repeat: 'monthly' }, null, TODAY);
    const [netflix] = (await upcomingPredictions(db, 7, TODAY)).filter((p) => p.label === 'Netflix');
    await markPredictionPaid(db, { key: netflix!.key, due: '2026-12-20', label: 'Netflix', amountCents: -1549 }, TODAY);
    await markPredictionPaid(db, { key: 'expected:1', due: '2026-12-21', label: 'Daycare', amountCents: -120000 }, TODAY);
    expect(await upcomingPredictions(db, 7, TODAY)).toEqual([]);
    // Marking twice is fine.
    await markPredictionPaid(db, { key: 'expected:1', due: '2026-12-21', label: 'Daycare', amountCents: -120000 }, TODAY);
    // Next month's daycare is still expected.
    expect((await upcomingPredictions(db, 40, TODAY)).filter((p) => p.label === 'Daycare').map((p) => p.date)).toEqual(['2027-01-21']);
    await unmarkPredictionPaid(db, netflix!.key, '2026-12-20');
    const back = await upcomingPredictions(db, 7, TODAY);
    expect(back.map((p) => p.label)).toEqual(['Netflix']);
    expect(upcomingTotals(back)).toEqual({ outCents: 1549, inCents: 0 });
  });

  it('a payment marked paid while overdue stays off the list on later days', async () => {
    const db = await setup();
    // Netflix was due Dec 20; on the 21st it shows as due today.
    const late = await upcomingPredictions(db, 7, '2026-12-21');
    expect(late.map((p) => [p.label, p.date, p.due])).toEqual([['Netflix', '2026-12-21', '2026-12-20']]);
    await markPredictionPaid(db, { key: late[0]!.key, due: late[0]!.due!, label: 'Netflix', amountCents: -1549 }, '2026-12-21');
    expect(await upcomingPredictions(db, 7, '2026-12-22')).toEqual([]);
  });

  it('deletes a bill you added, with Undo, and shows where it came from', async () => {
    const db = await setup();
    const id = await addExpectedItem(db, { label: 'Water bill', amountCents: -8000, date: '2026-12-19', repeat: 'none' }, null, TODAY);
    const detail = await predictionDetail(db, `expected:${id}`, TODAY);
    expect(detail).toMatchObject({ label: 'Water bill', source: 'expected', origin: { title: 'Added by you on Upcoming', lines: ['$80.00 to pay', 'Once, on 2026-12-19'] } });
    expect(detail!.next.map((p) => p.date)).toEqual(['2026-12-19']);
    await deleteExpectedItem(db, id);
    expect((await upcomingPredictions(db, 7, TODAY)).map((p) => p.label)).toEqual(['Netflix']);
    expect(await predictionDetail(db, `expected:${id}`, TODAY)).toBeNull();
    await expect(deleteExpectedItem(db, id)).rejects.toThrow(/already deleted/);
    await restoreExpectedItem(db, id);
    expect((await upcomingPredictions(db, 7, TODAY)).map((p) => p.label)).toEqual(['Water bill', 'Netflix']);
    // "Will no longer happen" (Ask Tally can still do it) also hides it.
    await stopPrediction(db, { key: `expected:${id}`, label: 'Water bill', amountCents: -8000 }, TODAY);
    expect((await upcomingPredictions(db, 7, TODAY)).map((p) => p.label)).toEqual(['Netflix']);
  });

  it('checks what you type', async () => {
    const db = await setup();
    const ok = { label: 'Water bill', amountCents: -8000, date: '2026-12-19', repeat: 'none' as const };
    await expect(addExpectedItem(db, { ...ok, label: ' ' }, null, TODAY)).rejects.toThrow(/Name it/);
    await expect(addExpectedItem(db, { ...ok, amountCents: 0 }, null, TODAY)).rejects.toThrow(/above zero/);
    await expect(addExpectedItem(db, { ...ok, date: '2026-12-01' }, null, TODAY)).rejects.toThrow(/today or a later/);
    await expect(addExpectedItem(db, { ...ok, date: '2099-01-01' }, null, TODAY)).rejects.toThrow(/more than a year/);
    await expect(addExpectedItem(db, { ...ok, date: 'soon' }, null, TODAY)).rejects.toThrow(/date/);
  });
});
