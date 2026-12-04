import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/**
 * A copy of Tally made with the installer (bug #34) has one secret in its Vercel settings:
 * TALLY_SETUP_KEY, made by the install page. Every other secret the app needs (sign-in, the
 * bank-token encryption key) is worked out from it here, so the person only ever pastes one value.
 * Sam's own Tally has no setup key and keeps reading its secrets from Vercel as before.
 */
export const setupKey = (): string => (process.env.TALLY_SETUP_KEY ?? '').trim();

/** True for a copy made with the installer. */
export const isSelfHosted = (): boolean => setupKey().length > 0;

/** A secret of its own for each purpose, all from the setup key (HKDF-SHA256). */
export function deriveSecret(purpose: string, key = setupKey()): string {
  return Buffer.from(hkdfSync('sha256', key, 'tally-installer', purpose, 32)).toString('base64');
}

/** The app's https address on Vercel when BETTER_AUTH_URL isn't set (Vercel fills in the domain). */
export function vercelAppUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const host = (env.VERCEL_PROJECT_PRODUCTION_URL ?? '').trim();
  return host ? `https://${host.replace(/^https?:\/\//, '').replace(/\/$/, '')}` : null;
}

/**
 * Fills in the settings an installer copy doesn't set by hand. Values already in the environment
 * always win. Runs once when the server starts (imported by the database module).
 */
export function applyDerivedSettings(env: NodeJS.ProcessEnv = process.env): void {
  const key = (env.TALLY_SETUP_KEY ?? '').trim();
  if (!key) return;
  env.BETTER_AUTH_SECRET ||= deriveSecret('better-auth', key);
  env.TOKEN_ENCRYPTION_KEY ||= deriveSecret('token-encryption', key);
  const url = vercelAppUrl(env);
  if (url) env.BETTER_AUTH_URL ||= url;
  if (env.BETTER_AUTH_URL) env.PLAID_REDIRECT_URI ||= new URL('/oauth', env.BETTER_AUTH_URL).toString();
  // People sign in with email and password (and then Face ID); Google is optional.
  env.ALLOW_PASSWORD_LOGIN ||= 'true';
  env.DATABASE_URL ||= env.POSTGRES_URL ?? '';
  if (!env.DATABASE_URL) delete env.DATABASE_URL;
}

/** Compares a pasted setup key with the real one without leaking how much of it matched. */
export function setupKeyMatches(pasted: string, key = setupKey()): boolean {
  if (!key) return false;
  const a = createHmac('sha256', 'compare').update(pasted.trim()).digest();
  const b = createHmac('sha256', 'compare').update(key).digest();
  return timingSafeEqual(a, b);
}

/** The value of the cookie that says "this browser proved it has the setup key". */
export const setupCookieValue = (key = setupKey()): string =>
  createHmac('sha256', deriveSecret('setup-cookie', key)).update('setup-ok').digest('base64url');

export const SETUP_COOKIE = 'tally_setup';

// Fill in the derived settings as soon as anything server-side loads this module.
applyDerivedSettings();
