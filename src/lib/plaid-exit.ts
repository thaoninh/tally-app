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
