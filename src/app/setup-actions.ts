'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { getDb } from '@/db';
import { ICON_IMAGE_MAX, ICON_STYLES, isIconColor } from '@/lib/app-icon';
import { cleanAppName, parseEmails, STEPS, type StepKey } from '@/lib/getting-started';
import { householdChange } from '@/lib/household';
import { isSetInEnvironment, saveAppConfig } from '@/server/app-config';
import { allowedEmails, household, requireUser } from '@/server/auth';
import { recordEvent } from '@/server/events';
import { markStep, needsSetup, savePlaidKeys } from '@/server/self-host';
import { isSelfHosted, SETUP_COOKIE, setupCookieValue, setupKeyMatches } from '@/server/setup-key';
import type { ActionResult } from './actions';

/**
 * Setup and Getting started for a copy made with the installer (bug #34). Setup works before
 * anyone has an account, so it checks the setup key (from the install page) instead of a session.
 */

async function signedIn<T>(work: () => Promise<T>, { anyApp = false } = {}): Promise<ActionResult<T>> {
  await requireUser();
  // Only installer copies keep their settings in the app; Sam's Tally keeps them in Vercel
  // (except Settings → Household, which works on every app).
  if (!anyApp && !isSelfHosted()) return fail('This app’s settings are kept in Vercel.');
  try {
    const data = await work();
    revalidatePath('/', 'layout');
    return { ok: true, data };
  } catch (error) {
    // A ZodError's message is its issues as JSON; show the first one's words instead.
    const message =
      error instanceof z.ZodError ? (error.issues[0]?.message ?? 'Something went wrong') : error instanceof Error ? error.message : 'Something went wrong';
    await recordEvent(await getDb(), 'action', message).catch(() => console.error('Setup action failed', error));
    return { ok: false, error: message };
  }
}

const fail = (error: string) => ({ ok: false as const, error });

async function setupOpen(): Promise<boolean> {
  return isSelfHosted() && (await needsSetup(await getDb()));
}

async function hasSetupCookie(): Promise<boolean> {
  return (await cookies()).get(SETUP_COOKIE)?.value === setupCookieValue();
}

/** Step 1 of Setup: the person pastes their setup key, proving the app is theirs. */
export async function unlockSetup(key: string): Promise<ActionResult<void>> {
  if (!(await setupOpen())) return fail('Setup is already done. Sign in instead.');
  if (!setupKeyMatches(String(key))) return fail('That isn’t this app’s setup key. Copy it again from the install page (step 6), or from Vercel: your project → Settings → Environment Variables → TALLY_SETUP_KEY.');
  (await cookies()).set(SETUP_COOKIE, setupCookieValue(), { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 });
  return { ok: true, data: undefined };
}

const setupInput = z.object({
  appName: z.string().max(60),
  email: z.string().trim().toLowerCase().email('Type your email address'),
  household: z.string().max(2000),
  timeZone: z.string().max(60),
});

/** Step 2: the app's name, the household list and time zone. The page then creates the account. */
export async function saveSetup(input: z.input<typeof setupInput>): Promise<ActionResult<{ emails: string[] }>> {
  if (!(await setupOpen())) return fail('Setup is already done. Sign in instead.');
  if (!(await hasSetupCookie())) return fail('Paste your setup key first.');
  const parsed = setupInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Check the form');
  const { emails: others, bad } = parseEmails(parsed.data.household);
  if (bad.length) return fail(`These don’t look like email addresses: ${bad.join(', ')}`);
  const emails = [parsed.data.email, ...others.filter((e) => e !== parsed.data.email)];
  const zone = validTimeZone(parsed.data.timeZone) ? parsed.data.timeZone : 'America/Los_Angeles';
  await saveAppConfig(await getDb(), {
    APP_NAME: cleanAppName(parsed.data.appName),
    ALLOWED_EMAILS: emails.join(','),
    TZ_HOUSEHOLD: zone,
  });
  return { ok: true, data: { emails } };
}

function validTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return Boolean(zone);
  } catch {
    return false;
  }
}

const stepKeys = STEPS.map((s) => s.key) as [StepKey, ...StepKey[]];

export async function markSetupStep(key: StepKey, done: boolean): Promise<ActionResult<void>> {
  return signedIn(async () => {
    await markStep(await getDb(), z.enum(stepKeys).parse(key), done);
  });
}

export async function savePlaidKeysAction(clientId: string, secret: string): Promise<ActionResult<{ env: 'production' | 'sandbox' }>> {
  return signedIn(async () => {
    if (isSetInEnvironment('PLAID_CLIENT_ID')) throw new Error('Plaid keys are set in Vercel for this app; change them there.');
    const result = await savePlaidKeys(await getDb(), String(clientId), String(secret));
    if (!result.ok) throw new Error(result.error);
    return { env: result.env };
  });
}

export async function saveGeminiKey(key: string): Promise<ActionResult<void>> {
  return signedIn(async () => {
    const value = String(key).replace(/\s+/g, '');
    if (value && !/^AIza[0-9A-Za-z_-]{35}$/.test(value)) throw new Error('Gemini keys start with “AIza” and are 39 characters. Copy it again from Google AI Studio.');
    await saveAppConfig(await getDb(), { GEMINI_API_KEY: value });
  });
}

export async function saveGoogleSignIn(clientId: string, clientSecret: string): Promise<ActionResult<void>> {
  return signedIn(async () => {
    const id = String(clientId).trim();
    const secret = String(clientSecret).trim();
    if (id || secret) {
      if (!/^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/.test(id)) throw new Error('The Client ID ends in .apps.googleusercontent.com. Copy it again from Google’s console.');
      if (secret.length < 20) throw new Error('Paste the Client secret too (it starts with GOCSPX-).');
    }
    await saveAppConfig(await getDb(), { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret });
  });
}

/** Settings → Household: who can sign in. Your own email always stays on it. */
export async function saveHousehold(text: string): Promise<ActionResult<{ emails: string[] }>> {
  return signedIn(
    async () => {
      const me = (await requireUser()).email.toLowerCase();
      const { emails, bad } = parseEmails(String(text));
      if (bad.length) throw new Error(`These don’t look like email addresses: ${bad.join(', ')}`);
      // Vercel's list can't be changed here: only people added on top of it are saved.
      const vercelList = isSetInEnvironment('ALLOWED_EMAILS') ? household().base : null;
      await saveAppConfig(await getDb(), householdChange({ me, entered: emails, vercelList }));
      return { emails: allowedEmails() };
    },
    { anyApp: true },
  );
}

const identityInput = z.object({
  name: z.string().max(60),
  style: z.enum(ICON_STYLES),
  color: z.string().max(20).refine(isIconColor, 'Pick one of the colors.'),
  /** A data: URL made in the browser (up to 512×512, PNG or JPEG); null keeps the saved one, '' removes it. */
  image: z.string().max(ICON_IMAGE_MAX, 'That picture is too big. Try a smaller one, or a screenshot of it.').nullable(),
});

/** Settings → Name and icon. */
export async function saveAppIdentity(input: z.input<typeof identityInput>): Promise<ActionResult<void>> {
  return signedIn(async () => {
    const v = identityInput.parse(input);
    if (v.image && !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(v.image)) throw new Error('That picture couldn’t be read. Try a PNG or JPEG.');
    await saveAppConfig(await getDb(), {
      APP_NAME: cleanAppName(v.name),
      ICON_STYLE: v.style,
      ICON_COLOR: v.color,
      ...(v.image === null ? {} : { ICON_IMAGE: v.image }),
    });
  });
}
