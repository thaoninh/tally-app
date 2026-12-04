import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDb, schema } from '@/db';
import { appName } from '@/lib/app-name';
import { householdFrom, type Household } from '@/lib/household';
import { loadAppConfig, onConfigChange } from './app-config';

const isProduction = process.env.NODE_ENV === 'production';

/** The household (ALLOWED_EMAILS plus Settings → Household's additions) and where each list comes from. */
export const household = (): Household => householdFrom(process.env, isProduction ? '' : 'demo@tally.local');

/** The household: only these email addresses can sign in. */
export const allowedEmails = (): string[] => household().all;

export const isAllowed = (email: string | null | undefined): boolean =>
  Boolean(email) && allowedEmails().includes(email!.toLowerCase());

export const passwordLoginEnabled = (): boolean =>
  process.env.ALLOW_PASSWORD_LOGIN === 'true' ||
  (!isProduction && process.env.ALLOW_PASSWORD_LOGIN !== 'false');

export const googleLoginEnabled = (): boolean =>
  Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

/** The address the app is served from; passkeys are bound to its host name. */
function appUrl(): URL {
  return new URL(process.env.BETTER_AUTH_URL?.trim() || 'http://localhost:3000');
}

async function createAuth() {
  const db = await getDb();
  return betterAuth({
    secret:
      process.env.BETTER_AUTH_SECRET ??
      (isProduction ? undefined : 'tally-local-development-secret-not-for-production'),
    baseURL: process.env.BETTER_AUTH_URL,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        passkey: schema.passkey,
      },
    }),
    plugins: [
      // Face ID, Touch ID and fingerprint sign-in. Passkeys belong to the app's own address.
      passkey({ rpID: appUrl().hostname, rpName: appName(), origin: appUrl().origin }),
    ],
    emailAndPassword: { enabled: passwordLoginEnabled(), minPasswordLength: 10 },
    socialProviders: googleLoginEnabled()
      ? {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID!.trim(),
            clientSecret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
            prompt: 'select_account',
          },
        }
      : {},
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // The household list may have just changed on another server (Settings → Household).
            await loadAppConfig(await getDb(), { force: true });
            if (!isAllowed(user.email)) {
              throw new APIError('FORBIDDEN', {
                message: 'This email is not on the household list. Ask to be added.',
              });
            }
            return { data: user };
          },
        },
      },
    },
  });
}

type Auth = Awaited<ReturnType<typeof createAuth>>;
const globalForAuth = globalThis as unknown as { tallyAuth?: Promise<Auth> };

// Saved settings changed (Google keys, app name): build the sign-in setup again on next use.
onConfigChange(() => {
  globalForAuth.tallyAuth = undefined;
});

export function getAuth(): Promise<Auth> {
  globalForAuth.tallyAuth ??= createAuth();
  return globalForAuth.tallyAuth;
}

export async function currentUser() {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || !isAllowed(session.user.email)) return null;
  return session.user;
}

/** Use at the top of every page and server action. Sends anyone else to the sign-in page. */
export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect('/login');
  return user;
}
