import { eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { appConfig } from '@/db/schema';
import { decrypt, encrypt } from './crypto';

/**
 * Settings a copy made with the installer keeps in its own database (bug #34), so its owner types
 * them into the app instead of into Vercel. They're copied into `process.env`, so the rest of the
 * code reads them the same way as Vercel settings. A value Vercel already sets always wins.
 */
export const CONFIG_KEYS = {
  APP_NAME: { secret: false },
  ALLOWED_EMAILS: { secret: false },
  /** Settings → Household's additions when ALLOWED_EMAILS comes from Vercel (src/lib/household.ts). */
  EXTRA_EMAILS: { secret: false },
  TZ_HOUSEHOLD: { secret: false },
  PLAID_CLIENT_ID: { secret: false },
  PLAID_SECRET: { secret: true },
  PLAID_ENV: { secret: false },
  GEMINI_API_KEY: { secret: true },
  GOOGLE_CLIENT_ID: { secret: false },
  GOOGLE_CLIENT_SECRET: { secret: true },
  VAPID_PUBLIC_KEY: { secret: false },
  VAPID_PRIVATE_KEY: { secret: true },
  ICON_STYLE: { secret: false },
  ICON_COLOR: { secret: false },
  ICON_IMAGE: { secret: false },
} as const;
export type ConfigKey = keyof typeof CONFIG_KEYS;

/** Saved per household, never copied into process.env: setup progress and similar. */
export type StateKey = 'checklist' | 'cron_last_run';

/** Which keys the environment set when the server started: those are never replaced. */
const fromEnvironment = new Set(Object.keys(CONFIG_KEYS).filter((k) => (process.env[k] ?? '').trim() !== ''));

export const isSetInEnvironment = (key: ConfigKey): boolean => fromEnvironment.has(key);

const RELOAD_MS = 30_000;
type Cache = { loadedAt: number; values: Map<string, string>; listeners: Set<() => void> };
const g = globalThis as unknown as { tallyConfig?: Cache };
const cache = (): Cache => (g.tallyConfig ??= { loadedAt: 0, values: new Map(), listeners: new Set() });

/** Run `fn` whenever a saved setting changes (to drop a cached Plaid or sign-in client). */
export function onConfigChange(fn: () => void): void {
  cache().listeners.add(fn);
}

function readValue(row: { value: string; secret: boolean }): string | null {
  try {
    return row.secret ? decrypt(row.value) : row.value;
  } catch {
    // A value saved under another setup key can't be read: treat it as missing.
    return null;
  }
}

/**
 * Copies the saved settings into process.env. Re-reads the database at most every 30 seconds
 * (or now, with `force`), so a change saved on another server shows up quickly.
 */
export async function loadAppConfig(db: Db, { force = false } = {}): Promise<void> {
  const c = cache();
  if (!force && Date.now() - c.loadedAt < RELOAD_MS) return;
  c.loadedAt = Date.now();
  const keys = Object.keys(CONFIG_KEYS) as ConfigKey[];
  const rows = await db.select().from(appConfig).where(inArray(appConfig.key, keys));
  const next = new Map<string, string>();
  for (const row of rows) {
    const v = readValue(row);
    if (v !== null && v !== '') next.set(row.key, v);
  }
  let changed = false;
  for (const key of keys) {
    if (fromEnvironment.has(key)) continue;
    const v = next.get(key);
    if (c.values.get(key) === v) continue;
    changed = true;
    if (v === undefined) delete process.env[key];
    else process.env[key] = v;
  }
  c.values = next;
  if (changed) for (const fn of c.listeners) fn();
}

/** Saves settings (an empty string removes one) and applies them on this server straight away. */
export async function saveAppConfig(db: Db, values: Partial<Record<ConfigKey, string>>): Promise<void> {
  for (const [key, raw] of Object.entries(values) as [ConfigKey, string][]) {
    const value = raw.trim();
    if (!value) {
      await db.delete(appConfig).where(eq(appConfig.key, key));
      continue;
    }
    const secret = CONFIG_KEYS[key].secret;
    const stored = secret ? encrypt(value) : value;
    await db
      .insert(appConfig)
      .values({ key, value: stored, secret })
      .onConflictDoUpdate({ target: appConfig.key, set: { value: stored, secret, updatedAt: sql`now()` } });
  }
  await loadAppConfig(db, { force: true });
}

/** A saved value as stored (not from the environment). Secrets come back decrypted. */
export async function readAppConfig(db: Db, key: ConfigKey): Promise<string | null> {
  const [row] = await db.select().from(appConfig).where(eq(appConfig.key, key));
  return row ? readValue(row) : null;
}

export async function readState<T>(db: Db, key: StateKey): Promise<T | null> {
  const [row] = await db.select().from(appConfig).where(eq(appConfig.key, `state:${key}`));
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function writeState(db: Db, key: StateKey, value: unknown): Promise<void> {
  const stored = JSON.stringify(value);
  await db
    .insert(appConfig)
    .values({ key: `state:${key}`, value: stored })
    .onConflictDoUpdate({ target: appConfig.key, set: { value: stored, updatedAt: sql`now()` } });
}

/** For tests: forget what was loaded, so the next load reads the database again. */
export function resetAppConfigCache(): void {
  const c = cache();
  for (const key of c.values.keys()) if (!fromEnvironment.has(key)) delete process.env[key];
  c.values = new Map();
  c.loadedAt = 0;
}
