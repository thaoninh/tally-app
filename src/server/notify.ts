import { and, eq, inArray } from 'drizzle-orm';
import webpush from 'web-push';
import type { Db } from '@/db';
import { accountLabel, accounts, categories, notifications, pushSubscriptions, user, userSettings } from '@/db/schema';
import { money, shortDate, todayIso } from '@/lib/format';
import { transactionsLink } from '@/lib/notice-link';
import type { Prediction } from '@/lib/predictions';
import { upcomingPredictions } from './predictions';
import { LOOK_DAYS, lookForCharges } from './receipts';
import type { PlaidPort } from './plaid';
import { syncAll, type NewTransaction, type SyncResult } from './sync';

export type Notice = { title: string; body: string; url: string; tag?: string };

const DEFAULT_LARGE_CHARGE = 50000;
/** Older transactions (history arriving after a new connection) never cause alerts. */
const RECENT_DAYS = 7;

export const pushConfigured = (): boolean =>
  Boolean(process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim());

export const vapidPublicKey = (): string | null => process.env.VAPID_PUBLIC_KEY?.trim() || null;

let configured = false;
function configure() {
  if (configured) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT?.trim() || process.env.BETTER_AUTH_URL?.trim() || 'https://localhost',
    process.env.VAPID_PUBLIC_KEY!.trim(),
    process.env.VAPID_PRIVATE_KEY!.trim(),
  );
  configured = true;
}

export type Sender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
) => Promise<unknown>;

const realSender: Sender = (subscription, payload) => {
  configure();
  return webpush.sendNotification(subscription, payload, { TTL: 60 * 60 * 24 });
};

/** Sends to every device of one person. Devices that unsubscribed are forgotten. */
export async function sendToUser(db: Db, userId: string, notice: Notice, send: Sender = realSender) {
  if (send === realSender && !pushConfigured()) return 0;
  const devices = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  let delivered = 0;
  for (const device of devices) {
    try {
      await send({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, JSON.stringify(notice));
      delivered += 1;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, device.id));
      } else {
        console.error('Notification failed', status, error);
      }
    }
  }
  return delivered;
}

/** Saves the notice in the person's in-app list, then sends it to their devices. */
export async function notifyUser(db: Db, userId: string, notice: Notice, send: Sender = realSender) {
  await db.insert(notifications).values({ userId, title: notice.title, body: notice.body, url: notice.url, tag: notice.tag ?? null });
  return sendToUser(db, userId, notice, send);
}

type Prefs = { largeChargeCents: number | null; review: boolean; connections: boolean; newTransactions: boolean; weekAhead: boolean };
const DEFAULT_PREFS: Prefs = { largeChargeCents: DEFAULT_LARGE_CHARGE, review: true, connections: true, newTransactions: true, weekAhead: true };

async function everyone(db: Db): Promise<{ id: string; prefs: Prefs }[]> {
  const people = await db.select({ id: user.id, s: userSettings }).from(user).leftJoin(userSettings, eq(userSettings.userId, user.id));
  return people.map(({ id, s }) => ({
    id,
    prefs: s
      ? {
          largeChargeCents: s.notifyLargeChargeCents ?? null,
          review: s.notifyReview,
          connections: s.notifyConnections,
          newTransactions: s.notifyNewTransactions,
          weekAhead: s.notifyWeekAhead,
        }
      : DEFAULT_PREFS,
  }));
}

const daysAgo = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

/** What to tell one person about a refresh, given their preferences. */
export function noticesFor(
  rows: (NewTransaction & { accountName: string; isTransfer: boolean })[],
  results: SyncResult[],
  prefs: { largeChargeCents: number | null; review: boolean; connections: boolean; newTransactions?: boolean },
  since = daysAgo(RECENT_DAYS),
): Notice[] {
  const notices: Notice[] = [];
  const recent = rows.filter((r) => r.date >= since);
  if (prefs.largeChargeCents !== null) {
    const large = recent
      .filter((r) => !r.isTransfer && r.amountCents <= -prefs.largeChargeCents!)
      .sort((a, b) => a.amountCents - b.amountCents);
    if (large.length === 1) {
      const r = large[0]!;
      notices.push({
        title: `Large charge: ${money(-r.amountCents)}`,
        body: `${r.merchant ?? r.name} on ${r.accountName}`,
        url: transactionsLink([r.id]),
        tag: `large-${r.id}`,
      });
    } else if (large.length > 1) {
      notices.push({
        title: `${large.length} large charges`,
        body: large
          .slice(0, 3)
          .map((r) => `${money(-r.amountCents)} ${r.merchant ?? r.name}`)
          .join(' · '),
        url: transactionsLink(large.map((x) => x.id)),
        tag: 'large',
      });
    }
  }
  const toReview = recent.filter((r) => r.categoryId === null).length;
  if (prefs.newTransactions && recent.length > 0) {
    // One notice for the whole refresh; it also says how many need a category. It opens exactly
    // these transactions (bug #21); the ones needing a category show as such there.
    const reviewNote = prefs.review && toReview > 0 ? `${toReview} need${toReview === 1 ? 's' : ''} a category.` : null;
    const newest = [...recent].sort((a, b) => b.date.localeCompare(a.date) || Math.abs(b.amountCents) - Math.abs(a.amountCents));
    const r = newest[0]!;
    const one = `${r.amountCents > 0 ? '+' : ''}${money(Math.abs(r.amountCents))} ${r.merchant ?? r.name}`;
    notices.push(
      recent.length === 1
        ? { title: `New transaction: ${one}`, body: [`On ${r.accountName}.`, reviewNote].filter(Boolean).join(' '), url: transactionsLink([r.id]), tag: `new-${r.id}` }
        : {
            title: `${recent.length} new transactions`,
            body: [newest.slice(0, 3).map((x) => `${x.amountCents > 0 ? '+' : ''}${money(Math.abs(x.amountCents))} ${x.merchant ?? x.name}`).join(' · '), reviewNote]
              .filter(Boolean)
              .join('. '),
            url: transactionsLink(newest.map((x) => x.id)),
            tag: 'new',
          },
    );
  } else if (prefs.review && toReview > 0) {
    notices.push({
      title: `${toReview} new transaction${toReview === 1 ? '' : 's'} to review`,
      body: 'Tap to give them a category.',
      url: '/review',
      tag: 'review',
    });
  }
  if (prefs.connections) {
    for (const r of results.filter((x) => x.needsLogin)) {
      notices.push({
        title: `${r.institution} needs you to sign in`,
        body: 'Open Accounts and tap Reconnect so Tally keeps getting new transactions.',
        url: '/accounts',
        tag: `login-${r.itemId}`,
      });
    }
  }
  return notices;
}

/** After a refresh, tells everyone in the household what is worth knowing. */
export async function notifyAfterSync(db: Db, results: SyncResult[], send: Sender = realSender) {
  const newRows = results.flatMap((r) => r.newTransactions ?? []);
  if (newRows.length === 0 && !results.some((r) => r.needsLogin)) return 0;
  const accountRows = await db.select({ id: accounts.id, name: accountLabel, hidden: accounts.hidden }).from(accounts);
  const accountName = new Map(accountRows.map((a) => [a.id, a.name]));
  // Hidden accounts are left out of the Transactions list, so they're left out of the count too (bug #21).
  const hiddenAccounts = new Set(accountRows.filter((a) => a.hidden).map((a) => a.id));
  const categoryIds = [...new Set(newRows.map((r) => r.categoryId).filter((id): id is number => id !== null))];
  const transferIds = new Set(
    categoryIds.length === 0
      ? []
      : (
          await db
            .select({ id: categories.id, kind: categories.kind })
            .from(categories)
            .where(inArray(categories.id, categoryIds))
        )
          .filter((c) => c.kind === 'transfer')
          .map((c) => c.id),
  );
  const rows = newRows.filter((r) => !hiddenAccounts.has(r.accountId)).map((r) => ({
    ...r,
    accountName: accountName.get(r.accountId) ?? 'your account',
    isTransfer: r.categoryId !== null && transferIds.has(r.categoryId),
  }));

  let sent = 0;
  for (const person of await everyone(db)) {
    for (const notice of noticesFor(rows, results, person.prefs)) sent += await notifyUser(db, person.id, notice, send);
  }
  return sent;
}

/** Sunday's notice: what Tally expects in the coming week. */
export function weekAheadNotice(predictions: Prediction[], today: string): Notice | null {
  if (predictions.length === 0) return null;
  const out = predictions.filter((p) => p.amountCents < 0).reduce((sum, p) => sum + p.amountCents, 0);
  const inn = predictions.filter((p) => p.amountCents > 0).reduce((sum, p) => sum + p.amountCents, 0);
  const totals = [out < 0 ? `${money(-out)} out` : null, inn > 0 ? `${money(inn)} in` : null].filter(Boolean).join(', ');
  const list = predictions
    .slice(0, 4)
    .map((p) => `${shortDate(p.date)} ${p.label} ${p.approximate ? '~' : ''}${money(Math.abs(p.amountCents))}`)
    .join(' · ');
  const more = predictions.length > 4 ? ` · and ${predictions.length - 4} more` : '';
  return {
    title: `This week: ${predictions.length} expected transaction${predictions.length === 1 ? '' : 's'} (${totals})`,
    body: `${list}${more}`,
    url: '/upcoming',
    tag: `week-${today}`,
  };
}

/** Sends the week-ahead notice to everyone who wants it, at most once a day per person. */
export async function notifyWeekAhead(db: Db, today = todayIso(), send: Sender = realSender) {
  const notice = weekAheadNotice(await upcomingPredictions(db, 7, today), today);
  if (!notice) return 0;
  let sent = 0;
  for (const person of await everyone(db)) {
    if (!person.prefs.weekAhead) continue;
    const [already] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.userId, person.id), eq(notifications.tag, notice.tag!)));
    if (already) continue;
    sent += await notifyUser(db, person.id, notice, send);
  }
  return sent;
}

/** Sundays in the household's time zone. */
export const isWeekAheadDay = (today: string) => new Date(`${today}T12:00:00Z`).getUTCDay() === 0;

/**
 * Looks again for the charges of receipts still waiting (bug #23) and tells whoever scanned each
 * one when Tally matched it, or when it gave up after LOOK_DAYS. Never throws.
 */
export async function checkReceipts(db: Db, now = new Date(), send: Sender = realSender) {
  try {
    const { matched, gaveUp } = await lookForCharges(db, now);
    for (const m of matched) {
      if (!m.userId) continue;
      await notifyUser(
        db,
        m.userId,
        {
          title: `Receipt matched: ${m.merchant ?? 'receipt'} ${money(m.totalCents)}`,
          body: m.splits.length > 1 ? `The charge is split into ${m.splits.length} categories.` : 'Its charge showed up and is filed by the receipt.',
          url: '/receipts',
          tag: `receipt-${m.receiptId}-matched`,
        },
        send,
      );
    }
    for (const g of gaveUp) {
      if (!g.userId) continue;
      await notifyUser(
        db,
        g.userId,
        {
          title: `No charge found for ${g.merchant ?? 'a receipt'} ${money(g.totalCents)}`,
          body: `Tally looked for ${LOOK_DAYS} days. Open Receipts to match it by hand or check its total and date.`,
          url: '/receipts',
          tag: `receipt-${g.receiptId}-not-found`,
        },
        send,
      );
    }
    return { matched: matched.length, gaveUp: gaveUp.length };
  } catch (error) {
    console.error('Receipt matching failed', error);
    return { matched: 0, gaveUp: 0 };
  }
}

/** Refreshes every connection, then sends any alerts and matches waiting receipts. */
export async function syncAllAndNotify(db: Db, plaid: PlaidPort) {
  const results = await syncAll(db, plaid);
  try {
    await notifyAfterSync(db, results);
  } catch (error) {
    console.error('Could not send notifications', error);
  }
  await checkReceipts(db);
  return results;
}
