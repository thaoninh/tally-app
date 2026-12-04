import { count, eq } from 'drizzle-orm';
import { Configuration, CountryCode, PlaidApi, PlaidEnvironments } from 'plaid/legacy';
import type { Db } from '@/db';
import { passkey, plaidItems, pushSubscriptions, user } from '@/db/schema';
import { checklist, type Checklist, type ChecklistFacts, type StepKey } from '@/lib/getting-started';
import { householdFrom } from '@/lib/household';
import { loadAppConfig, readAppConfig, readState, saveAppConfig, writeState } from './app-config';
import { isSelfHosted } from './setup-key';

/**
 * A copy made with the installer (bug #34): the keys it makes for itself, whether it still needs
 * Setup, and its Getting started checklist.
 */

/** Notification keys: made once, the first time an installer copy starts, and kept in its database. */
export async function ensureSelfHostKeys(db: Db): Promise<void> {
  if (!isSelfHosted()) return;
  await loadAppConfig(db, { force: true });
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return;
  if (await readAppConfig(db, 'VAPID_PUBLIC_KEY')) return;
  const { default: webpush } = await import('web-push');
  const keys = webpush.generateVAPIDKeys();
  await saveAppConfig(db, { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey });
}

/** Setup is open only on an installer copy that nobody has signed up to yet. */
export async function needsSetup(db: Db): Promise<boolean> {
  if (!isSelfHosted()) return false;
  const [row] = await db.select({ n: count() }).from(user);
  return (row?.n ?? 0) === 0;
}

/** The app's own address, for the links people paste into Plaid and Google. */
export function appAddress(): string {
  return (process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

export const plaidRedirectUri = (): string => process.env.PLAID_REDIRECT_URI || `${appAddress()}/oauth`;
export const googleRedirectUri = (): string => `${appAddress()}/api/auth/callback/google`;

type Marked = Partial<Record<StepKey, string>>;

export async function markStep(db: Db, key: StepKey, done: boolean): Promise<void> {
  const marked = (await readState<Marked>(db, 'checklist')) ?? {};
  if (done) marked[key] = new Date().toISOString();
  else delete marked[key];
  await writeState(db, 'checklist', marked);
}

export async function gettingStarted(db: Db, userId: string): Promise<Checklist> {
  const [banks, keys, push, marked] = await Promise.all([
    db.select({ n: count() }).from(plaidItems),
    db.select({ n: count() }).from(passkey).where(eq(passkey.userId, userId)),
    db.select({ n: count() }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)),
    readState<Marked>(db, 'checklist'),
  ]);
  const facts: ChecklistFacts = {
    plaidKeys: !process.env.PLAID_CLIENT_ID || !process.env.PLAID_SECRET
      ? 'none'
      : process.env.PLAID_ENV === 'production'
        ? 'production'
        : 'sandbox',
    banks: banks[0]?.n ?? 0,
    householdEmails: householdFrom(process.env).all.length,
    hasPasskey: (keys[0]?.n ?? 0) > 0,
    hasPush: (push[0]?.n ?? 0) > 0,
    gemini: Boolean(process.env.GEMINI_API_KEY),
    google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    marked: marked ?? {},
  };
  return checklist(facts);
}

/** What Plaid said about a pair of keys. */
export type PlaidKeyCheck = { ok: true; env: 'production' | 'sandbox' } | { ok: false; error: string };

type Probe = (env: 'production' | 'sandbox', clientId: string, secret: string) => Promise<boolean>;

/** Asks Plaid for one bank on its list: works only with keys that belong to that environment. */
const realProbe: Probe = async (env, clientId, secret) => {
  const api = new PlaidApi(
    new Configuration({
      basePath: PlaidEnvironments[env],
      baseOptions: { headers: { 'PLAID-CLIENT-ID': clientId, 'PLAID-SECRET': secret }, timeout: 20_000 },
    }),
  );
  try {
    await api.institutionsGet({ count: 1, offset: 0, country_codes: [CountryCode.Us] });
    return true;
  } catch (error) {
    const code = (error as { response?: { data?: { error_code?: string } } }).response?.data?.error_code;
    if (code) return false;
    throw new Error('Could not reach Plaid. Try again in a moment.');
  }
};

/**
 * Tries the keys on Plaid's real-bank service first, then its test service, so the person never
 * has to say which one they pasted.
 */
export async function checkPlaidKeys(clientId: string, secret: string, probe: Probe = realProbe): Promise<PlaidKeyCheck> {
  const id = clientId.replace(/\s+/g, '');
  const sec = secret.replace(/\s+/g, '');
  if (!/^[a-f0-9]{24}$/i.test(id)) return { ok: false, error: `That client_id has ${id.length} characters; Plaid’s have 24 letters and digits. Copy it again from Plaid’s Keys page.` };
  if (!/^[a-f0-9]{30}$/i.test(sec)) return { ok: false, error: `That secret has ${sec.length} characters; Plaid’s have 30 letters and digits. Copy it again from Plaid’s Keys page.` };
  if (await probe('production', id, sec)) return { ok: true, env: 'production' };
  if (await probe('sandbox', id, sec)) return { ok: true, env: 'sandbox' };
  return { ok: false, error: 'Plaid didn’t accept these keys. Check you copied the client_id and the secret from the same Plaid team.' };
}

export async function savePlaidKeys(db: Db, clientId: string, secret: string, probe?: Probe): Promise<PlaidKeyCheck> {
  const result = await checkPlaidKeys(clientId, secret, probe);
  if (result.ok) {
    await saveAppConfig(db, {
      PLAID_CLIENT_ID: clientId.replace(/\s+/g, ''),
      PLAID_SECRET: secret.replace(/\s+/g, ''),
      PLAID_ENV: result.env,
    });
  }
  return result;
}

/** The daily job on an installer copy: true (and recorded) if it hasn't run in the last 20 hours. */
export async function claimDailyRun(db: Db, now = new Date()): Promise<boolean> {
  const last = await readState<string>(db, 'cron_last_run');
  if (last && now.getTime() - new Date(last).getTime() < 20 * 60 * 60 * 1000) return false;
  await writeState(db, 'cron_last_run', now.toISOString());
  return true;
}
