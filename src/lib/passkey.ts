/**
 * Adding a passkey needs a sign-in from the last day (Better Auth's "fresh session" rule), but
 * Tally keeps people signed in for 30 days. This spots that refusal so the page can ask the
 * person to confirm with Google first instead of showing "Session is not fresh".
 */
export function needsRecentSignIn(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'SESSION_NOT_FRESH' || /session is not fresh/i.test(error.message ?? '');
}

/** Where Google sends the person back to after confirming: Settings, with Face ID open. */
export const PASSKEY_SETUP_RETURN = '/settings?passkey=setup#passkey';
