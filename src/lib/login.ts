/**
 * In-app browsers (Instagram, Facebook, Gmail and other apps that open links inside themselves) can't
 * use passkeys, and Google refuses to sign in inside them, so the sign-in page points people to the
 * phone's real browser or to email and password there.
 */
export function isInAppBrowser(userAgent: string): boolean {
  return /\b(FBAN|FBAV|FB_IAB|Instagram|Line\/|LinkedInApp|Snapchat|Twitter|TikTok|musical_ly|Pinterest|GSA\/|MicroMessenger|WhatsApp|Messenger)\b|; wv\)/i.test(userAgent);
}

export type LoginMethod = 'passkey' | 'google' | 'password';

/**
 * The one method shown as the solid primary button; the others are outlined. Creating an account is
 * done with the form, so its button leads there. Otherwise: Face ID / fingerprint once it has worked
 * or been set up on this device (`passkeyHere`), then Google, then email and password. A browser that
 * merely supports passkeys still shows that button, outlined: leading with it sent people who never
 * set one up (or on staging, where prod's passkeys can't work) into an error (QA 2026-12-18).
 */
export function primaryLogin(
  available: { passkey: boolean; passkeyHere?: boolean; google: boolean; password: boolean },
  mode: 'in' | 'up',
): LoginMethod | null {
  if (mode === 'up' && available.password) return 'password';
  if (available.passkey && available.passkeyHere) return 'passkey';
  if (available.google) return 'google';
  if (available.password) return 'password';
  if (available.passkey) return 'passkey';
  return null;
}

/** Remembered on the device once Face ID / fingerprint works or is set up here (no secret, just a flag). */
const PASSKEY_HERE = 'tally:passkey-here';

export function passkeyUsedHere(): boolean {
  try {
    return window.localStorage.getItem(PASSKEY_HERE) === '1';
  } catch {
    return false;
  }
}

export function rememberPasskeyHere(used: boolean): void {
  try {
    if (used) window.localStorage.setItem(PASSKEY_HERE, '1');
    else window.localStorage.removeItem(PASSKEY_HERE);
  } catch {
    // Private mode or storage blocked: the button just stays outlined.
  }
}

/** The line under the Face ID / fingerprint button, saying when it can work. */
export const PASSKEY_NOTE = 'Works once it’s turned on in Settings on this device.';

/** The page heading and line under it for signing in and for creating an account. */
export function loginHeading(mode: 'in' | 'up'): { title: string; subtitle: string } {
  return mode === 'in'
    ? { title: 'Sign in', subtitle: 'Only people on the household list can sign in.' }
    : {
        title: 'Create your account',
        subtitle: 'Use an email address that is on the household list. Other addresses can’t make an account.',
      };
}

/**
 * What to do about a forgotten password. There is no reset email (no mail service is set up), so this
 * names only the ways in that really exist on this browser.
 */
export function forgotPasswordHelp(appName: string, other: { passkey: boolean; google: boolean }): string {
  const ways = [other.google && '“Continue with Google”', other.passkey && 'Face ID or fingerprint'].filter(Boolean);
  const start = `Forgot your password? ${appName} can’t email a reset link.`;
  return ways.length
    ? `${start} Use ${ways.join(' or ')} instead, or ask whoever set up ${appName} for help.`
    : `${start} Ask whoever set up ${appName} for help.`;
}
