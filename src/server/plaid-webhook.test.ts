import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { plaidItems, securities } from '@/db/schema';
import { listHoldings } from './data';
import { createFakePlaid } from './fake-plaid';
import { ensureWebhooks, handlePlaidWebhook, shouldRefresh, verifyPlaidWebhook } from './plaid-webhook';
import { refreshPrices } from './prices';
import { connectItem, syncItem } from './sync';
import { testDb } from './test-db';

const now = new Date('2026-11-20T15:00:00Z');
const opts = { today: '2026-11-20', now };

/** Signs a body the way Plaid does: an ES256 JWT holding the body's SHA-256. */
function signedBy(keyId: string, body: string, iat = Math.floor(now.getTime() / 1000)) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'ES256', kid: keyId, typ: 'JWT' });
  const payload = b64({ iat, request_body_sha256: createHash('sha256').update(body).digest('hex') });
  const signature = sign('sha256', Buffer.from(`${head}.${payload}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return { jwt: `${head}.${payload}.${signature}`, jwk: { ...publicKey.export({ format: 'jwk' }), expired_at: null } };
}

describe('verifyPlaidWebhook', () => {
  const body = JSON.stringify({ webhook_type: 'HOLDINGS', webhook_code: 'DEFAULT_UPDATE', item_id: 'item-1' });

  it('accepts a body signed by Plaid', async () => {
    const fake = createFakePlaid();
    const { jwt, jwk } = signedBy('k1', body);
    fake.state.webhookKeys.set('k1', jwk);
    expect(await verifyPlaidWebhook(body, jwt, fake.port, now)).toBe(true);
  });

  it('refuses a changed body, a missing or forged signature, an old one, or an expired key', async () => {
    const fake = createFakePlaid();
    const { jwt, jwk } = signedBy('k2', body);
    fake.state.webhookKeys.set('k2', jwk);
    expect(await verifyPlaidWebhook(body.replace('item-1', 'item-2'), jwt, fake.port, now)).toBe(false);
    expect(await verifyPlaidWebhook(body, null, fake.port, now)).toBe(false);
    expect(await verifyPlaidWebhook(body, 'not.a.jwt', fake.port, now)).toBe(false);

    // Signed by someone else's key under Plaid's key id.
    const forged = signedBy('k2', body);
    expect(await verifyPlaidWebhook(body, forged.jwt, fake.port, now)).toBe(false);

    const old = signedBy('k3', body, Math.floor(now.getTime() / 1000) - 10 * 60);
    fake.state.webhookKeys.set('k3', old.jwk);
    expect(await verifyPlaidWebhook(body, old.jwt, fake.port, now)).toBe(false);

    const expired = signedBy('k4', body);
    fake.state.webhookKeys.set('k4', { ...expired.jwk, expired_at: 1 });
    expect(await verifyPlaidWebhook(body, expired.jwt, fake.port, now)).toBe(false);
  });
});

describe('handlePlaidWebhook', () => {
  it('refreshes the connection with new holdings right away', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    const [item] = await db.select().from(plaidItems);

    // Sold AAPL for a new listing at the brokerage.
    fake.state.securities.push({ security_id: 'sec_ant', name: 'Ant - Nasdaq', ticker_symbol: 'ANT', type: 'equity', is_cash_equivalent: false });
    fake.state.holdings = fake.state.holdings.filter((h) => h.security_id !== 'sec_aapl');
    fake.state.holdings.push({ account_id: 'acc_brokerage', security_id: 'sec_ant', quantity: 476, institution_price: 96.86, institution_price_as_of: '2026-11-20', institution_value: 46105.36, cost_basis: 46000, iso_currency_code: 'USD' });

    const sent: number[] = [];
    const result = await handlePlaidWebhook(db, fake.port, { webhook_type: 'HOLDINGS', webhook_code: 'DEFAULT_UPDATE', item_id: item!.itemId }, async (_db, r) => {
      sent.push(r.length);
    });
    expect(result).toMatchObject({ ok: true });
    expect(sent).toEqual([1]);
    const tickers = (await listHoldings(db)).map((h) => h.ticker);
    expect(tickers).toContain('ANT');
    expect(tickers).not.toContain('AAPL');
  });

  it('ignores webhooks that bring no new data, and unknown connections', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    expect(shouldRefresh({ webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE' })).toBe(true);
    expect(shouldRefresh({ webhook_type: 'ITEM', webhook_code: 'WEBHOOK_UPDATE_ACKNOWLEDGED' })).toBe(false);
    expect(await handlePlaidWebhook(db, fake.port, { webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE', item_id: 'nope' })).toBeNull();
  });
});

describe('ensureWebhooks', () => {
  it('points older connections at Tally once', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    const url = 'https://tally.example/api/plaid/webhook';
    expect(await ensureWebhooks(db, fake.port, url)).toBe(2);
    expect([...fake.state.webhooks.values()]).toEqual([url, url]);
    expect(await ensureWebhooks(db, fake.port, url)).toBe(0);
    expect(fake.state.webhookUpdates).toBe(2);
    expect(await ensureWebhooks(db, fake.port, null)).toBe(0);
  });
});

describe('security names', () => {
  it('replaces a placeholder like "Ant - Nasdaq" with the real name, and sync keeps it', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    fake.state.securities.push({ security_id: 'sec_ant', name: 'Ant - Nasdaq', ticker_symbol: 'ANT', type: 'equity', is_cash_equivalent: false });
    fake.state.holdings.push({ account_id: 'acc_brokerage', security_id: 'sec_ant', quantity: 534, institution_price: 96.86, institution_price_as_of: '2026-11-20', institution_value: 51723.24, cost_basis: null, iso_currency_code: 'USD' });
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    const nameOf = async () => (await db.select().from(securities)).find((s) => s.ticker === 'ANT')?.name;
    expect(await nameOf()).toBe('Ant - Nasdaq');

    await refreshPrices(db, ['ANT', 'VTI'], {
      now,
      source: async (symbol) => ({
        closes: [{ date: '2026-11-20', close: 97.17 }],
        name: symbol === 'ANT' ? 'Anthropic, PBC' : 'Vanguard Total Stock Market Index Fund ETF',
      }),
    });
    expect(await nameOf()).toBe('Anthropic, PBC');
    // A real name from the brokerage is left alone.
    expect((await db.select().from(securities)).find((s) => s.ticker === 'VTI')?.name).toBe('Total Stock Market ETF');

    const [item] = await db.select().from(plaidItems);
    await syncItem(db, fake.port, item!.id, opts);
    expect(await nameOf()).toBe('Anthropic, PBC');
  });
});
