import { createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { plaidItems } from '@/db/schema';
import { decrypt } from './crypto';
import { checkReceipts, notifyAfterSync } from './notify';
import type { PlaidPort, PlaidWebhookKey } from './plaid';
import { syncItem, type SyncResult } from './sync';

/** Plaid signs each webhook; a signature older than this is refused (replays). */
const MAX_AGE_SECONDS = 5 * 60;

const keyCache = new Map<string, PlaidWebhookKey>();

const fromBase64Url = (part: string) => Buffer.from(part, 'base64url');

/**
 * Checks the Plaid-Verification header: an ES256 JWT signed with one of Plaid's keys whose
 * payload holds the SHA-256 of the exact body and when it was signed.
 * See https://plaid.com/docs/api/webhooks/webhook-verification/
 */
export async function verifyPlaidWebhook(
  body: string,
  jwt: string | null,
  plaid: Pick<PlaidPort, 'webhookKey'>,
  now: Date = new Date(),
): Promise<boolean> {
  if (!jwt) return false;
  const parts = jwt.split('.');
  if (parts.length !== 3) return false;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  try {
    const header = JSON.parse(fromBase64Url(headerPart).toString('utf8')) as { alg?: string; kid?: string };
    if (header.alg !== 'ES256' || !header.kid) return false;
    let key = keyCache.get(header.kid);
    if (!key) {
      key = await plaid.webhookKey(header.kid);
      keyCache.set(header.kid, key);
    }
    if (key.expired_at) return false;
    const { expired_at: _expired, ...jwk } = key;
    void _expired;
    const signed = verify(
      'sha256',
      Buffer.from(`${headerPart}.${payloadPart}`),
      { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
      fromBase64Url(signaturePart),
    );
    if (!signed) return false;
    const payload = JSON.parse(fromBase64Url(payloadPart).toString('utf8')) as { iat?: number; request_body_sha256?: string };
    if (typeof payload.iat !== 'number' || now.getTime() / 1000 - payload.iat > MAX_AGE_SECONDS) return false;
    const expected = Buffer.from(createHash('sha256').update(body).digest('hex'));
    const claimed = Buffer.from(payload.request_body_sha256 ?? '');
    return expected.length === claimed.length && timingSafeEqual(expected, claimed);
  } catch {
    return false;
  }
}

export type PlaidWebhook = { webhook_type?: string; webhook_code?: string; item_id?: string };

/** Webhooks that mean Plaid has newer data (or a problem) for a connection worth a refresh. */
const REFRESH_ON = new Set([
  'TRANSACTIONS:SYNC_UPDATES_AVAILABLE',
  'TRANSACTIONS:DEFAULT_UPDATE',
  'HOLDINGS:DEFAULT_UPDATE',
  'INVESTMENTS_TRANSACTIONS:DEFAULT_UPDATE',
  'ITEM:ERROR',
  'ITEM:LOGIN_REPAIRED',
]);

export const shouldRefresh = (hook: PlaidWebhook) => REFRESH_ON.has(`${hook.webhook_type}:${hook.webhook_code}`);

/** Refreshes the connection a webhook is about, then sends any alerts. Null when nothing to do. */
export async function handlePlaidWebhook(
  db: Db,
  plaid: PlaidPort,
  hook: PlaidWebhook,
  notify: (db: Db, results: SyncResult[]) => Promise<void> = async (d, r) => void (await notifyAfterSync(d, r)),
): Promise<SyncResult | null> {
  if (!shouldRefresh(hook) || !hook.item_id) return null;
  const [item] = await db.select({ id: plaidItems.id }).from(plaidItems).where(eq(plaidItems.itemId, hook.item_id));
  if (!item) return null;
  const result = await syncItem(db, plaid, item.id);
  await notify(db, [result]).catch((error) => console.error('Could not send notifications', error));
  // New charges may be the ones scanned receipts are waiting for (bug #23).
  if (result.ok && result.added > 0) await checkReceipts(db);
  return result;
}

/**
 * Points every connection's webhook at Tally. Connections made before webhooks existed have
 * none; new ones get it from the link token. Only calls Plaid to change one that differs.
 */
export async function ensureWebhooks(db: Db, plaid: PlaidPort, url: string | null): Promise<number> {
  if (!url) return 0;
  let changed = 0;
  for (const item of await db.select().from(plaidItems)) {
    try {
      const token = decrypt(item.accessToken);
      if ((await plaid.getWebhook(token)) === url) continue;
      await plaid.setWebhook(token, url);
      changed += 1;
    } catch (error) {
      console.error(`Could not set the webhook for ${item.institutionName}`, error);
    }
  }
  return changed;
}
