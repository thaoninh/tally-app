import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, appEvents, notifications, user } from '@/db/schema';
import { probableDuplicates } from '@/lib/account-names';
import { listAccounts } from './data';
import { dismissAccountDuplicate, notDuplicateIds, undoDismissAccountDuplicate } from './duplicates';
import { dismissEvents, recentEvents, restoreEvents } from './events';
import { deleteNotifications, listNotifications, restoreNotifications, unreadNotifications } from './inbox';
import { updateAccount } from './mutations';
import { testDb } from './test-db';

/* Resolve or dismiss what Tally flags (QA 2026-12-18 B8), each with Undo. */

describe('Possible duplicate accounts', () => {
  async function setup() {
    const db = await testDb();
    const [a, b, c] = await db
      .insert(accounts)
      .values([
        { name: 'CREDIT CARD', type: 'credit_card', institutionName: 'Chase', mask: '1234' },
        { name: 'CREDIT CARD', type: 'credit_card', institutionName: 'Chase', mask: '1234' },
        { name: 'CREDIT CARD', type: 'credit_card', institutionName: 'Chase', mask: '9999' },
      ])
      .returning({ id: accounts.id });
    const flagged = async () => {
      const shown = (await listAccounts(db)).filter((x) => !x.hidden);
      return [...probableDuplicates(shown, await notDuplicateIds(db))].sort((x, y) => x - y);
    };
    return { db, a: a!.id, b: b!.id, c: c!.id, flagged };
  }

  it('"Not a duplicate" clears the flag on both, remembers why, and Undo brings it back', async () => {
    const { db, a, b, c, flagged } = await setup();
    expect(await flagged()).toEqual([a, b]);
    const marked = await dismissAccountDuplicate(db, b, '  Two cards on one account  ');
    expect(marked.sort()).toEqual([a, b]);
    expect(await flagged()).toEqual([]);
    // The flag stays gone after a reload, and a third copy brings it back.
    const [d] = await db.insert(accounts).values({ name: 'CREDIT CARD', type: 'credit_card', institutionName: 'Chase', mask: '1234' }).returning({ id: accounts.id });
    expect(await flagged()).toEqual([a, b, d!.id]);
    await db.delete(accounts).where(eq(accounts.id, d!.id));
    await undoDismissAccountDuplicate(db, marked);
    expect(await flagged()).toEqual([a, b]);
    // An account that isn't flagged can't be dismissed.
    await expect(dismissAccountDuplicate(db, c, null)).rejects.toThrow(/isn’t flagged/);
  });

  it('keeps the reason', async () => {
    const { db, a } = await setup();
    await dismissAccountDuplicate(db, a, '  Two cards on one account  ');
    const [row] = await db.select({ reason: accounts.notDuplicateReason }).from(accounts).where(eq(accounts.id, a));
    expect(row?.reason).toBe('Two cards on one account');
  });

  it('"Hide this one" resolves it with the hide every account has, and showing it again flags it again', async () => {
    const { db, a, b, flagged } = await setup();
    await updateAccount(db, b, { hidden: true });
    expect(await flagged()).toEqual([]);
    await updateAccount(db, b, { hidden: false });
    expect(await flagged()).toEqual([a, b]);
  });
});

describe('Recent problems', () => {
  it('dismisses one or all, and Undo brings back exactly those', async () => {
    const db = await testDb();
    await db.insert(appEvents).values([
      { kind: 'sync', message: 'one', createdAt: new Date('2026-12-01T00:00:00Z') },
      { kind: 'sync', message: 'two', createdAt: new Date('2026-12-02T00:00:00Z') },
      { kind: 'action', message: 'three', createdAt: new Date('2026-12-03T00:00:00Z') },
    ]);
    const messages = async () => (await recentEvents(db)).map((e) => e.message);
    expect(await messages()).toEqual(['three', 'two', 'one']);
    const [two] = (await recentEvents(db)).filter((e) => e.message === 'two');

    const one = await dismissEvents(db, [two!.id], new Date('2026-12-18T10:00:00.123Z'));
    expect(one.count).toBe(1);
    expect(await messages()).toEqual(['three', 'one']);

    const all = await dismissEvents(db, 'all', new Date('2026-12-18T10:05:00.456Z'));
    expect(all.count).toBe(2);
    expect(await messages()).toEqual([]);

    // Undo of "Dismiss all" brings back only what it dismissed, not the one dismissed before.
    await restoreEvents(db, all.at);
    expect(await messages()).toEqual(['three', 'one']);
    await restoreEvents(db, one.at);
    expect(await messages()).toEqual(['three', 'two', 'one']);
    expect((await dismissEvents(db, [])).count).toBe(0);
  });
});

describe('Deleting notifications', () => {
  it('deletes one or every read one for that person only, keeps them for Undo, and Undo brings them back', async () => {
    const db = await testDb();
    await db.insert(user).values([
      { id: 'a', name: 'A', email: 'a@x.test' },
      { id: 'b', name: 'B', email: 'b@x.test' },
    ]);
    const [n1, n2] = await db
      .insert(notifications)
      .values([
        { userId: 'a', title: 'Read one', body: '', url: '/', readAt: new Date() },
        { userId: 'a', title: 'Unread one', body: '', url: '/' },
        { userId: 'a', title: 'Old read', body: '', url: '/', readAt: new Date(), tag: 'card-x' },
        { userId: 'b', title: 'Their read one', body: '', url: '/', readAt: new Date() },
      ])
      .returning({ id: notifications.id });
    const titles = async (who = 'a') => (await listNotifications(db, who)).map((n) => n.title).sort();

    const one = await deleteNotifications(db, 'a', [n2!.id], new Date('2026-12-18T10:00:00.001Z'));
    expect(one.count).toBe(1);
    expect(await titles()).toEqual(['Old read', 'Read one']);
    expect(await unreadNotifications(db, 'a')).toBe(0);
    // Someone else's notification can't be deleted by id.
    expect((await deleteNotifications(db, 'b', [n1!.id])).count).toBe(0);

    const read = await deleteNotifications(db, 'a', 'read', new Date('2026-12-18T10:01:00.002Z'));
    expect(read.count).toBe(2);
    expect(await titles()).toEqual([]);
    expect(await titles('b')).toEqual(['Their read one']);
    // Still stored, so a notice sent once per tag isn't sent again.
    expect((await db.select().from(notifications)).length).toBe(4);

    await restoreNotifications(db, 'a', read.at);
    expect(await titles()).toEqual(['Old read', 'Read one']);
    await restoreNotifications(db, 'a', one.at);
    expect(await titles()).toEqual(['Old read', 'Read one', 'Unread one']);
    expect(await unreadNotifications(db, 'a')).toBe(1);
  });
});
