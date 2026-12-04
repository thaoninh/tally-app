import { describe, expect, it } from 'vitest';
import { isActivePath } from './nav';

describe('isActivePath', () => {
  it('matches Home only on the root', () => {
    expect(isActivePath('/', '/')).toBe(true);
    expect(isActivePath('/cash-flow', '/')).toBe(false);
  });

  it('matches the page and pages under it', () => {
    expect(isActivePath('/reports', '/reports')).toBe(true);
    expect(isActivePath('/accounts/statements', '/accounts')).toBe(true);
    expect(isActivePath('/settings', '/settings')).toBe(true);
  });

  it('does not match a different page', () => {
    expect(isActivePath('/cash-flow', '/reports')).toBe(false);
    expect(isActivePath('/income', '/upcoming')).toBe(false);
  });

  it('does not match a longer path that only shares a prefix', () => {
    expect(isActivePath('/incomes', '/income')).toBe(false);
    expect(isActivePath('/notifications-old', '/notifications')).toBe(false);
  });
});
