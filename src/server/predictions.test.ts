import { describe, expect, it } from 'vitest';
import { accounts, notifications, pushSubscriptions, transactions, user } from '@/db/schema';
import { predictFromHistory, seriesKey, withMortgages, type HistoryRow } from '@/lib/predictions';
import { createMortgage } from './loans';
import { listNotifications, markAllNotificationsRead, markNotificationRead, unreadNotifications } from './inbox';
import { isWeekAheadDay, notifyWeekAhead, weekAheadNotice } from './notify';
import { listStoppedPredictions, predictionDetail, resumePrediction, stopPrediction, upcomingPredictions } from './predictions';
import { testDb } from './test-db';

const row = (date: string, amountCents: number, merchant: string, over: Partial<HistoryRow> = {}): HistoryRow => ({
  date,
  amountCents,
  name: merchant.toUpperCase(),
  merchant,
  accountName: 'Checking',
  recurring: false,
  ...over,
});
const monthly = (merchant: string, cents: number, day: string, months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) =>
  months.map((m) => row(`${m}-${day}`, cents, merchant));

describe('predicting from history', () => {
  it('finds monthly, weekly and yearly series and skips one-off or irregular spending', () => {
    const history = [
      ...monthly('Netflix', -1549, '22', ['2026-07', '2026-08', '2026-09', '2026-10']),
      // Groceries every week, but the amount jumps around: not a prediction.
      ...['2026-10-20', '2026-10-27', '2026-11-03', '2026-11-10', '2026-11-17'].map((d, i) => row(d, -(5000 + i * 4000), 'Safeway')),
      // A cleaner every Friday for the same amount.
      ...['2026-10-23', '2026-10-30', '2026-11-06', '2026-11-13'].map((d) => row(d, -12000, 'Maria Cleaning')),
      row('2025-11-24', -9900, 'Costco Membership', { recurring: true }),
      row('2024-11-24', -9900, 'Costco Membership', { recurring: true }),
      row('2026-11-01', -40000, 'Furniture Store'),
      // Payroll every two weeks, a little different each time.
      ...['2026-10-09', '2026-10-23', '2026-11-06'].map((d, i) => row(d, 400000 + i * 15000, 'Acme Payroll')),
    ];
    const got = predictFromHistory(history, '2026-11-19', '2026-11-25');
    expect(got.map((p) => [p.date, p.label, p.amountCents, p.cadence])).toEqual(
      expect.arrayContaining([
        ['2026-11-22', 'Netflix', -1549, 'monthly'],
        ['2026-11-20', 'Maria Cleaning', -12000, 'weekly'],
        ['2026-11-20', 'Acme Payroll', 415000, 'biweekly'],
        ['2026-11-24', 'Costco Membership', -9900, 'yearly'],
      ]),
    );
    expect(got).toHaveLength(4);
    expect(got.find((p) => p.label === 'Acme Payroll')!.approximate).toBe(true);
  });

  it('drops a series that missed its date, keeps one a day late, and honours "will no longer happen"', () => {
    const late = monthly('Gym', -4000, '17', ['2026-07', '2026-08', '2026-09', '2026-10']);
    const gone = monthly('Old Magazine', -999, '01', ['2026-06', '2026-07', '2026-08', '2026-09']);
    const got = predictFromHistory([...late, ...gone], '2026-11-19', '2026-11-25');
    expect(got.map((p) => [p.label, p.date])).toEqual([['Gym', '2026-11-19']]);

    const netflix = monthly('Netflix', -1549, '22', ['2026-08', '2026-09', '2026-10']);
    const key = seriesKey(netflix[0]!);
    expect(key).toBe('out:netflix');
    expect(predictFromHistory(netflix, '2026-11-19', '2026-11-25', new Map([[key, '2026-11-01']]))).toEqual([]);
    // It charged again after you stopped it: expected again.
    const again = [...netflix, row('2026-11-22', -1549, 'Netflix')];
    expect(predictFromHistory(again, '2026-12-19', '2026-12-25', new Map([[key, '2026-11-01']]))).toHaveLength(1);
  });

  it('adds mortgage payments unless the bank already shows the same payment', () => {
    const bank = predictFromHistory(monthly('Big Bank Mtg', -224865, '01', ['2026-08', '2026-09', '2026-10', '2026-11']), '2026-11-28', '2026-12-04');
    const dues = [
      { key: 'mortgage:1', label: 'Home payment', date: '2026-12-01', cents: 224865 },
      { key: 'mortgage:2', label: 'Oak St payment', date: '2026-12-01', cents: 175000 },
    ];
    expect(withMortgages(bank, dues).map((p) => p.label)).toEqual(['Big Bank Mtg', 'Oak St payment']);
    expect(withMortgages([], dues, new Map([['mortgage:2', '2026-11-01']])).map((p) => p.key)).toEqual(['mortgage:1']);
  });
});

describe('upcoming, the week-ahead notification and the inbox', () => {
  it('predicts from the database, stops and resumes, and notifies once a week', async () => {
    const db = await testDb();
    const today = '2026-11-22';
    expect(isWeekAheadDay(today)).toBe(true);
    expect(isWeekAheadDay('2026-11-23')).toBe(false);
    const [checking] = await db.insert(accounts).values({ name: 'Checking', type: 'checking', balanceCents: 0 }).returning({ id: accounts.id });
    await db.insert(transactions).values(
      ['2026-08-24', '2026-09-24', '2026-10-24'].map((date) => ({ accountId: checking!.id, date, amountCents: -1549, name: 'NETFLIX.COM', merchant: 'Netflix' })),
    );
    await createMortgage(db, {
      name: 'Home mortgage', lender: 'Big Bank', ratePercent: 6, paymentCents: 179865, escrowCents: 45000,
      paymentDay: 1, balanceCents: 30_000_000, balanceDate: '2026-11-01', propertyId: null,
    });

    const week = await upcomingPredictions(db, 14, today);
    expect(week.map((p) => [p.date, p.label, p.amountCents])).toEqual([
      ['2026-11-24', 'Netflix', -1549],
      ['2026-12-01', 'Home mortgage payment', -224865],
    ]);

    await stopPrediction(db, { key: 'out:netflix', label: 'Netflix', amountCents: -1549 }, today);
    expect((await upcomingPredictions(db, 14, today)).map((p) => p.label)).toEqual(['Home mortgage payment']);
    expect((await listStoppedPredictions(db)).map((s) => s.label)).toEqual(['Netflix']);
    await resumePrediction(db, 'out:netflix');
    expect(await upcomingPredictions(db, 14, today)).toHaveLength(2);

    const notice = weekAheadNotice(week, today)!;
    expect(notice.title).toBe('This week: 2 expected transactions ($2,264.14 out)');
    expect(notice.body).toBe('Nov 24 Netflix $15.49 · Dec 1 Home mortgage payment $2,248.65');
    expect(weekAheadNotice([], today)).toBeNull();

    await db.insert(user).values({ id: 'a', name: 'A', email: 'a@x.test' });
    await db.insert(pushSubscriptions).values({ userId: 'a', endpoint: 'https://push.test/a', p256dh: 'p256dh-key-a', auth: 'auth-a' });
    const sent: string[] = [];
    const send = async (_sub: unknown, payload: string) => {
      sent.push(JSON.parse(payload).title);
    };
    expect(await notifyWeekAhead(db, '2026-11-26', send)).toBe(1);
    // The cron running twice the same day doesn't send it twice.
    expect(await notifyWeekAhead(db, '2026-11-26', send)).toBe(0);
    // Netflix is two days late by then, so still expected.
    expect(sent).toEqual(['This week: 2 expected transactions ($2,264.14 out)']);

    // Saved in the inbox, unread until you read it.
    await db.insert(notifications).values({ userId: 'a', title: 'Second', body: '', url: '/' });
    expect(await unreadNotifications(db, 'a')).toBe(2);
    const [newest, older] = await listNotifications(db, 'a');
    expect(newest!.title).toBe('Second');
    await markNotificationRead(db, 'a', older!.id);
    expect(await unreadNotifications(db, 'a')).toBe(1);
    await markNotificationRead(db, 'nobody', newest!.id);
    expect(await unreadNotifications(db, 'a')).toBe(1);
    await markNotificationRead(db, 'a', older!.id, false);
    await markAllNotificationsRead(db, 'a');
    expect(await unreadNotifications(db, 'a')).toBe(0);
  });

  it('shows what is behind one prediction', async () => {
    const db = await testDb();
    const today = '2026-11-22';
    const [checking] = await db.insert(accounts).values({ name: 'Checking', type: 'checking', balanceCents: 0 }).returning({ id: accounts.id });
    await db.insert(transactions).values([
      ...['2026-08-24', '2026-09-24', '2026-10-24'].map((date) => ({ accountId: checking!.id, date, amountCents: -1549, name: 'NETFLIX.COM 866', merchant: 'Netflix' })),
      { accountId: checking!.id, date: '2026-10-25', amountCents: -1549, name: 'HULU', merchant: 'Hulu' },
    ]);
    const home = await createMortgage(db, {
      name: 'Home mortgage', lender: 'Big Bank', ratePercent: 6, paymentCents: 179865, escrowCents: 45000,
      paymentDay: 1, balanceCents: 30_000_000, balanceDate: '2026-11-01', propertyId: null,
    });

    const netflix = (await predictionDetail(db, 'out:netflix', today))!;
    expect(netflix.label).toBe('Netflix');
    expect(netflix.history.map((h) => h.date)).toEqual(['2026-10-24', '2026-09-24', '2026-08-24']);
    expect(netflix.next.map((p) => p.date).slice(0, 2)).toEqual(['2026-11-24', '2026-12-24']);
    expect(netflix.stopped).toBeNull();

    await stopPrediction(db, { key: 'out:netflix', label: 'Netflix', amountCents: -1549 }, today);
    const stopped = (await predictionDetail(db, 'out:netflix', today))!;
    expect(stopped.next).toEqual([]);
    expect(stopped.stopped).toEqual({ stoppedOn: today, amountCents: -1549 });

    const mortgage = (await predictionDetail(db, `mortgage:${home}`, today))!;
    expect(mortgage.label).toBe('Home mortgage payment');
    expect(mortgage.origin!.lines).toEqual(['Big Bank, due on day 1 of each month', 'Principal and interest $1,798.65 + escrow $450.00']);
    expect(await predictionDetail(db, 'out:nothing here', today)).toBeNull();
  });
});
