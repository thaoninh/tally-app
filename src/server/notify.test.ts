import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, categories, notifications, pushSubscriptions, transactions, user } from '@/db/schema';
import { notifyAfterSync, noticesFor, sendToUser } from './notify';
import { listTransactions } from './data';
import { transactionIdsForNotice } from './inbox';
import { saveNotificationPrefs } from './mutations';
import { testDb } from './test-db';

const row = (over: Partial<Parameters<typeof noticesFor>[0][number]> = {}) => ({
  id: 1,
  accountId: 1,
  date: '2026-11-17',
  amountCents: -2500,
  name: 'COFFEE',
  merchant: 'Coffee',
  categoryId: 5,
  accountName: 'Sapphire',
  isTransfer: false,
  ...over,
});
const prefs = { largeChargeCents: 50000, review: true, connections: true };
const withNew = { ...prefs, newTransactions: true };

describe('alerts', () => {
  it('flags recent large charges, skips transfers and old history', () => {
    const notices = noticesFor(
      [
        row({ id: 1, amountCents: -89900, merchant: 'Apple Store' }),
        row({ id: 2, amountCents: -120000, isTransfer: true }),
        row({ id: 3, amountCents: -200000, date: '2025-01-01' }),
        row({ id: 4, amountCents: 300000 }),
      ],
      [],
      prefs,
      '2026-11-10',
    );
    expect(notices).toEqual([
      { title: 'Large charge: $899.00', body: 'Apple Store on Sapphire', url: '/transactions?ids=1', tag: 'large-1' },
    ]);
  });

  it('summarizes several large charges, review items and sign-in problems', () => {
    const notices = noticesFor(
      [row({ id: 1, amountCents: -60000 }), row({ id: 2, amountCents: -70000, categoryId: null })],
      [{ itemId: 9, institution: 'Chase', ok: false, needsLogin: true, added: 0, updated: 0, removed: 0, holdings: 0, message: null }],
      prefs,
      '2026-11-10',
    );
    expect(notices.map((n) => n.title)).toEqual([
      '2 large charges',
      '1 new transaction to review',
      'Chase needs you to sign in',
    ]);
    // Opens Chase's own row on Accounts, with its Reconnect button (QA 2026-12-18 B6).
    expect(notices.at(-1)?.url).toBe('/accounts#connection-9');
    expect(noticesFor([row({ amountCents: -60000 })], [], { largeChargeCents: null, review: false, connections: false }, '2026-11-10')).toEqual([]);
  });

  it('tells you about new transactions, folding in how many need a category', () => {
    expect(noticesFor([row({ id: 7, amountCents: -1250, merchant: 'Blue Bottle' })], [], withNew, '2026-11-10')).toEqual([
      { title: 'New transaction: $12.50 Blue Bottle', body: 'On Sapphire.', url: '/transactions?ids=7', tag: 'new-7' },
    ]);
    const many = noticesFor(
      [
        row({ id: 1, date: '2026-11-15', amountCents: -1250 }),
        row({ id: 2, date: '2026-11-17', amountCents: 250000, merchant: 'Acme Payroll', categoryId: null }),
        row({ id: 3, date: '2025-01-01', amountCents: -999 }),
      ],
      [],
      withNew,
      '2026-11-10',
    );
    expect(many).toEqual([
      { title: '2 new transactions', body: '+$2,500.00 Acme Payroll · $12.50 Coffee. 1 needs a category.', url: '/transactions?ids=2,1', tag: 'new' },
    ]);
  });

  it('sends to each person by their own choices and forgets dead devices', async () => {
    const db = await testDb();
    await db.insert(user).values([
      { id: 'a', name: 'A', email: 'a@x.test' },
      { id: 'b', name: 'B', email: 'b@x.test' },
    ]);
    await db.insert(pushSubscriptions).values([
      { userId: 'a', endpoint: 'https://push.test/a', p256dh: 'p256dh-key-a', auth: 'auth-a' },
      { userId: 'b', endpoint: 'https://push.test/b', p256dh: 'p256dh-key-b', auth: 'auth-b' },
      { userId: 'b', endpoint: 'https://push.test/gone', p256dh: 'p256dh-key-c', auth: 'auth-c' },
    ]);
    await saveNotificationPrefs(db, 'b', { largeChargeCents: null, review: true, connections: true, newTransactions: false, weekAhead: true });
    await saveNotificationPrefs(db, 'a', { largeChargeCents: 50000, review: true, connections: true, newTransactions: false, weekAhead: true });
    const [category] = await db.select().from(categories);
    const sent: string[] = [];
    const send = async (sub: { endpoint: string }, payload: string) => {
      if (sub.endpoint.endsWith('gone')) throw Object.assign(new Error('gone'), { statusCode: 410 });
      sent.push(`${sub.endpoint} ${JSON.parse(payload).title}`);
    };
    const today = new Date().toISOString().slice(0, 10);
    await notifyAfterSync(
      db,
      [
        {
          itemId: 1, institution: 'Chase', ok: true, added: 1, updated: 0, removed: 0, holdings: 0, message: null,
          newTransactions: [{ id: 1, accountId: 1, date: today, amountCents: -75000, name: 'TV', merchant: 'TV Shop', categoryId: category!.id }],
        },
      ],
      send,
    );
    expect(sent).toEqual(['https://push.test/a Large charge: $750.00']);
    // Also kept in the app's list for the person it was sent to.
    expect((await db.select().from(notifications)).map((n) => [n.userId, n.title, n.readAt])).toEqual([['a', 'Large charge: $750.00', null]]);
    expect(await sendToUser(db, 'b', { title: 'Hi', body: '', url: '/' }, send)).toBe(1);
    expect((await db.select().from(pushSubscriptions)).map((s) => s.endpoint).sort()).toEqual([
      'https://push.test/a',
      'https://push.test/b',
    ]);
    expect(await sendToUser(db, 'nobody', { title: 't', body: '', url: '/' }, send)).toBe(0);
  });

  // Bug #21: "6 new transactions" but the list didn't show all 6 or mark which were new.
  it('counts only transactions the list shows and links to exactly those', async () => {
    const db = await testDb();
    await db.insert(user).values({ id: 'a', name: 'A', email: 'a@x.test' });
    const [shown] = await db.insert(accounts).values({ name: 'Checking', type: 'checking' }).returning({ id: accounts.id });
    const [hidden] = await db.insert(accounts).values({ name: 'Old card', type: 'credit_card', hidden: true }).returning({ id: accounts.id });
    const today = new Date().toISOString().slice(0, 10);
    const rows = await db
      .insert(transactions)
      .values([
        { accountId: shown!.id, date: today, amountCents: -1250, name: 'COFFEE', merchant: 'Coffee' },
        { accountId: shown!.id, date: today, amountCents: -900, name: 'BAGEL', merchant: 'Bagel' },
        { accountId: hidden!.id, date: today, amountCents: -500, name: 'GUM', merchant: 'Gum' },
      ])
      .returning({ id: transactions.id, accountId: transactions.accountId, date: transactions.date, amountCents: transactions.amountCents, name: transactions.name, merchant: transactions.merchant, categoryId: transactions.categoryId });
    await notifyAfterSync(
      db,
      [{ itemId: 1, institution: 'Chase', ok: true, added: 3, updated: 0, removed: 0, holdings: 0, message: null, newTransactions: rows }],
      async () => undefined,
    );
    const [notice] = await db.select().from(notifications).where(eq(notifications.tag, 'new'));
    expect(notice!.title).toBe('2 new transactions');
    const ids = new URL(notice!.url, 'https://x.test').searchParams.get('ids')!.split(',').map(Number);
    const listed = await listTransactions(db, { ids });
    expect(listed.map((r) => r.merchant).sort()).toEqual(['Bagel', 'Coffee']);
  });

  it('finds the transactions an older notice without ids was about', async () => {
    const db = await testDb();
    await db.insert(user).values({ id: 'a', name: 'A', email: 'a@x.test' });
    const [account] = await db.insert(accounts).values({ name: 'Checking', type: 'checking' }).returning({ id: accounts.id });
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);
    const today = new Date().toISOString().slice(0, 10);
    const [earlier] = await db.insert(notifications).values({ userId: 'a', title: '1 new transaction', body: '', url: '/transactions', tag: 'new', createdAt: at(60) }).returning();
    const inserted = await db
      .insert(transactions)
      .values([
        { accountId: account!.id, date: today, amountCents: -100, name: 'BEFORE', createdAt: at(61) },
        { accountId: account!.id, date: today, amountCents: -200, name: 'A', createdAt: at(3) },
        { accountId: account!.id, date: today, amountCents: -90000, name: 'B', createdAt: at(2) },
        { accountId: account!.id, date: '2020-01-01', amountCents: -300, name: 'OLD HISTORY', createdAt: at(2) },
        { accountId: account!.id, date: today, amountCents: -400, name: 'AFTER', createdAt: at(-1) },
      ])
      .returning({ id: transactions.id, name: transactions.name });
    const [notice] = await db.insert(notifications).values({ userId: 'a', title: '2 new transactions', body: '', url: '/review', tag: 'new', createdAt: at(1) }).returning();
    const [large] = await db.insert(notifications).values({ userId: 'a', title: 'Large', body: '', url: '/transactions', tag: 'large', createdAt: at(1) }).returning();
    const name = new Map(inserted.map((r) => [r.id, r.name]));
    expect((await transactionIdsForNotice(db, 'a', notice!.id))!.map((id) => name.get(id)).sort()).toEqual(['A', 'B']);
    expect((await transactionIdsForNotice(db, 'a', large!.id))!.map((id) => name.get(id))).toEqual(['B']);
    expect((await transactionIdsForNotice(db, 'a', earlier!.id))!.map((id) => name.get(id))).toEqual(['BEFORE']);
    // Someone else's notice, or one that isn't about transactions, finds nothing.
    expect(await transactionIdsForNotice(db, 'b', notice!.id)).toBeNull();
  });
});
