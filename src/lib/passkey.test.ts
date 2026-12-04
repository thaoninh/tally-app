import { describe, expect, it } from 'vitest';
import { needsRecentSignIn } from './passkey';

describe('needsRecentSignIn', () => {
  it('spots Better Auth refusing a stale session', () => {
    expect(needsRecentSignIn({ code: 'SESSION_NOT_FRESH', message: 'Session is not fresh' })).toBe(true);
    expect(needsRecentSignIn({ message: 'Session is not fresh' })).toBe(true);
  });

  it('leaves other errors alone', () => {
    expect(needsRecentSignIn(null)).toBe(false);
    expect(needsRecentSignIn({ code: 'UNAUTHORIZED', message: 'Unauthorized' })).toBe(false);
    expect(needsRecentSignIn({ message: 'The operation either timed out or was not allowed.' })).toBe(false);
  });
});
