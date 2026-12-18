import { describe, expect, it } from 'vitest';
import { plainLinkError } from './plaid-exit';

describe('Plaid set-up errors in plain words', () => {
  it('explains a missing OAuth redirect instead of showing Plaid’s config message', () => {
    for (const raw of [
      'Plaid OAuth redirect is not configured for this app',
      'OAuth redirect URI must be configured in the developer dashboard. See https://dashboard.plaid.com/team/api',
    ]) {
      const text = plainLinkError(raw);
      expect(text).toMatch(/^Connecting banks isn’t set up on this copy of Tally yet: /);
      expect(text).toContain('Allowed redirect URIs');
    }
  });
  it('explains bad keys', () => {
    expect(plainLinkError('INVALID_API_KEYS')).toMatch(/didn’t accept its keys/);
  });
  it('passes other messages through unchanged', () => {
    expect(plainLinkError('Could not reach Plaid. Try again in a moment.')).toBe('Could not reach Plaid. Try again in a moment.');
  });
});
