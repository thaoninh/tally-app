/** A clear message for Plaid's connect window closing, including Plaid's own error code. */
export function describeExit(
  error: { error_code?: string; error_message?: string; display_message?: string | null } | null,
  metadata: { institution?: { name?: string } | null; status?: string | null } | null,
): string | null {
  if (!error) return null;
  const bank = metadata?.institution?.name ?? 'The bank';
  const said = error.display_message || error.error_message || 'an unexpected error occurred';
  const hint =
    error.error_code === 'INTERNAL_SERVER_ERROR' || error.error_code === 'INSTITUTION_DOWN' || error.error_code === 'INSTITUTION_NOT_RESPONDING'
      ? ' This is on Plaid’s or the bank’s side. Try again in a few minutes.'
      : '';
  return `${bank}: ${said}${error.error_code ? ` (${error.error_code})` : ''}.${hint}`;
}

/**
 * Plaid's set-up errors in plain words (QA finding 15). Starting a connection can fail because this
 * copy of the app isn't set up with Plaid the way it needs: the return address for bank sign-ins
 * (/oauth) isn't on Plaid's allowed list, or the keys are wrong. Plaid's own wording ("OAuth redirect
 * URI must be configured…") means nothing to the person tapping Connect. Other messages pass through.
 */
export function plainLinkError(message: string): string {
  const text = message.toLowerCase();
  const setup = 'Connecting banks isn’t set up on this copy of Tally yet';
  if (/redirect/.test(text) && /oauth|configur|allow|dashboard|register/.test(text))
    return `${setup}: the address banks return to after you sign in (/oauth) isn’t on Plaid’s allowed list. Whoever runs this Tally adds it in Plaid’s dashboard (Developers → API → Allowed redirect URIs).`;
  if (/invalid_api_keys|client_id|invalid secret|secret.*(invalid|missing)|api keys?/.test(text))
    return `${setup}: Plaid didn’t accept its keys. Whoever runs this Tally checks the Plaid client ID and secret.`;
  if (/not set up|not configured/.test(text) && /plaid/.test(text)) return `${setup}. ${message}`;
  return message;
}
