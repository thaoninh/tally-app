import { describe, expect, it } from 'vitest';
import { applyDerivedSettings, deriveSecret, setupKeyMatches, vercelAppUrl } from './setup-key';

describe('setup key (installer copies, bug #34)', () => {
  it('works out a different, stable secret for each purpose', () => {
    const a = deriveSecret('better-auth', 'key-1');
    expect(a).toBe(deriveSecret('better-auth', 'key-1'));
    expect(a).not.toBe(deriveSecret('token-encryption', 'key-1'));
    expect(a).not.toBe(deriveSecret('better-auth', 'key-2'));
    expect(Buffer.from(a, 'base64')).toHaveLength(32);
  });

  it('fills in only what the environment leaves out', () => {
    const env: NodeJS.ProcessEnv = {
      TALLY_SETUP_KEY: 'k',
      VERCEL_PROJECT_PRODUCTION_URL: 'our-money.vercel.app',
      TOKEN_ENCRYPTION_KEY: 'mine',
      POSTGRES_URL: 'postgres://x',
    } as unknown as NodeJS.ProcessEnv;
    applyDerivedSettings(env);
    expect(env.BETTER_AUTH_SECRET).toBe(deriveSecret('better-auth', 'k'));
    expect(env.TOKEN_ENCRYPTION_KEY).toBe('mine');
    expect(env.BETTER_AUTH_URL).toBe('https://our-money.vercel.app');
    expect(env.PLAID_REDIRECT_URI).toBe('https://our-money.vercel.app/oauth');
    expect(env.ALLOW_PASSWORD_LOGIN).toBe('true');
    expect(env.DATABASE_URL).toBe('postgres://x');
  });

  it('leaves an app without a setup key (Sam’s Tally) alone', () => {
    const env = { BETTER_AUTH_URL: 'https://tally.example' } as unknown as NodeJS.ProcessEnv;
    applyDerivedSettings(env);
    expect(env).toEqual({ BETTER_AUTH_URL: 'https://tally.example' });
  });

  it('reads the Vercel address', () => {
    expect(vercelAppUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'a.vercel.app' } as unknown as NodeJS.ProcessEnv)).toBe('https://a.vercel.app');
    expect(vercelAppUrl({} as unknown as NodeJS.ProcessEnv)).toBeNull();
  });

  it('matches a pasted key, ignoring spaces around it', () => {
    expect(setupKeyMatches(' abc \n', 'abc')).toBe(true);
    expect(setupKeyMatches('abd', 'abc')).toBe(false);
    expect(setupKeyMatches('abc', '')).toBe(false);
  });
});
