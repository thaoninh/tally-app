import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appConfig, passkey, plaidItems, user } from '@/db/schema';
import { loadAppConfig, readAppConfig, readState, resetAppConfigCache, saveAppConfig } from './app-config';
import { checkPlaidKeys, claimDailyRun, ensureSelfHostKeys, gettingStarted, markStep, needsSetup, savePlaidKeys } from './self-host';
import { householdChange, householdFrom } from '@/lib/household';
import { testDb } from './test-db';

const ID = 'a'.repeat(24);
const SECRET = 'b'.repeat(30);

describe('installer copies (bug #34)', () => {
  beforeEach(() => {
    process.env.TALLY_SETUP_KEY = 'test-setup-key';
    resetAppConfigCache();
  });
  afterEach(() => {
    delete process.env.TALLY_SETUP_KEY;
    resetAppConfigCache();
  });

  it('keeps settings in the database, encrypts secrets, and copies them into process.env', async () => {
    const db = await testDb();
    await saveAppConfig(db, { APP_NAME: 'Our Money', GEMINI_API_KEY: 'AIza-secret' });
    expect(process.env.APP_NAME).toBe('Our Money');
    expect(process.env.GEMINI_API_KEY).toBe('AIza-secret');
    const rows = await db.select().from(appConfig);
    const gemini = rows.find((r) => r.key === 'GEMINI_API_KEY')!;
    expect(gemini.secret).toBe(true);
    expect(gemini.value).not.toContain('AIza-secret');
    expect(await readAppConfig(db, 'GEMINI_API_KEY')).toBe('AIza-secret');
    await saveAppConfig(db, { GEMINI_API_KEY: '' });
    expect(process.env.GEMINI_API_KEY).toBeUndefined();
  });

  it('copies the people added on Settings → Household into the sign-in list', async () => {
    const db = await testDb();
    const before = process.env.ALLOWED_EMAILS;
    process.env.ALLOWED_EMAILS = 'me@example.com';
    try {
      await saveAppConfig(db, householdChange({ me: 'me@example.com', entered: ['friend@example.com'], vercelList: ['me@example.com'] }));
      expect(householdFrom(process.env).all).toEqual(['me@example.com', 'friend@example.com']);
      await saveAppConfig(db, householdChange({ me: 'me@example.com', entered: [], vercelList: ['me@example.com'] }));
      expect(householdFrom(process.env).all).toEqual(['me@example.com']);
    } finally {
      if (before === undefined) delete process.env.ALLOWED_EMAILS;
      else process.env.ALLOWED_EMAILS = before;
    }
  });

  it('picks up a change saved on another server when it reloads', async () => {
    const db = await testDb();
    await saveAppConfig(db, { APP_NAME: 'One' });
    await db.update(appConfig).set({ value: 'Two' });
    await loadAppConfig(db);
    expect(process.env.APP_NAME).toBe('One');
    await loadAppConfig(db, { force: true });
    expect(process.env.APP_NAME).toBe('Two');
  });

  it('makes its own notification keys once', async () => {
    const db = await testDb();
    const before = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY };
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    try {
      await ensureSelfHostKeys(db);
      const first = await readAppConfig(db, 'VAPID_PUBLIC_KEY');
      expect(first).toBeTruthy();
      expect(process.env.VAPID_PRIVATE_KEY).toBeTruthy();
      await ensureSelfHostKeys(db);
      expect(await readAppConfig(db, 'VAPID_PUBLIC_KEY')).toBe(first);
    } finally {
      if (before.pub) process.env.VAPID_PUBLIC_KEY = before.pub;
      if (before.priv) process.env.VAPID_PRIVATE_KEY = before.priv;
    }
  });

  it('opens Setup only until someone signs up, and never without a setup key', async () => {
    const db = await testDb();
    expect(await needsSetup(db)).toBe(true);
    await db.insert(user).values({ id: 'u1', name: 'A', email: 'a@x.com' });
    expect(await needsSetup(db)).toBe(false);
    delete process.env.TALLY_SETUP_KEY;
    expect(await needsSetup(await testDb())).toBe(false);
  });

  it('tries Plaid’s real-bank service first, then its test service', async () => {
    const tried: string[] = [];
    const probe = (ok: string) => async (env: 'production' | 'sandbox') => {
      tried.push(env);
      return env === ok;
    };
    expect(await checkPlaidKeys(ID, SECRET, probe('production'))).toEqual({ ok: true, env: 'production' });
    expect(tried).toEqual(['production']);
    expect(await checkPlaidKeys(ID, SECRET, probe('sandbox'))).toEqual({ ok: true, env: 'sandbox' });
    expect((await checkPlaidKeys(ID, SECRET, probe('none'))).ok).toBe(false);
    expect(await checkPlaidKeys('short', SECRET, probe('production'))).toMatchObject({ ok: false });
    expect(await checkPlaidKeys(ID, 'short', probe('production'))).toMatchObject({ ok: false });
  });

  it('saves Plaid keys only when Plaid accepts them', async () => {
    const db = await testDb();
    expect((await savePlaidKeys(db, ID, SECRET, async () => false)).ok).toBe(false);
    expect(await readAppConfig(db, 'PLAID_SECRET')).toBeNull();
    await savePlaidKeys(db, ` ${ID} `, SECRET, async (env) => env === 'production');
    expect(process.env.PLAID_ENV).toBe('production');
    expect(process.env.PLAID_CLIENT_ID).toBe(ID);
    expect(await readAppConfig(db, 'PLAID_SECRET')).toBe(SECRET);
  });

  it('tracks the checklist per household, from data and from Done', async () => {
    const db = await testDb();
    await db.insert(user).values({ id: 'u1', name: 'A', email: 'a@x.com' });
    let list = await gettingStarted(db, 'u1');
    expect(list.steps.find((s) => s.key === 'passkey')!.status).toBe('todo');
    await db.insert(passkey).values({ id: 'pk', publicKey: 'k', userId: 'u1', credentialID: 'c', counter: 0, deviceType: 'singleDevice', backedUp: false });
    await db.insert(plaidItems).values({ itemId: 'item', accessToken: 'x', institutionName: 'Bank', kind: 'banking' });
    await markStep(db, 'phone', true);
    list = await gettingStarted(db, 'u1');
    expect(list.steps.find((s) => s.key === 'passkey')!.status).toBe('done');
    expect(list.steps.find((s) => s.key === 'first-bank')!.status).toBe('done');
    expect(list.steps.find((s) => s.key === 'phone')!.status).toBe('done');
    await markStep(db, 'phone', false);
    expect(await readState(db, 'checklist')).toEqual({});
  });

  it('runs the daily job at most once in 20 hours without a cron secret', async () => {
    const db = await testDb();
    const t = new Date('2026-12-04T13:00:00Z');
    expect(await claimDailyRun(db, t)).toBe(true);
    expect(await claimDailyRun(db, new Date('2026-12-05T05:00:00Z'))).toBe(false);
    expect(await claimDailyRun(db, new Date('2026-12-05T13:00:00Z'))).toBe(true);
  });
});
