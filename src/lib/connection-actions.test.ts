import { describe, expect, it } from 'vitest';
import { connectionConfirm } from './connection-actions';

describe('connectionConfirm', () => {
  it('warns that a removed connection must be added again and counts toward the Plaid limit', () => {
    const c = connectionConfirm('remove', 'Chase');
    const text = c.body.join(' ');
    expect(c.title).toBe('Remove Chase connection?');
    expect(c.danger).toBe(true);
    expect(text).toMatch(/add it again/);
    expect(text).toMatch(/Plaid connection limit/);
  });

  it('says updating or reconnecting keeps the same connection', () => {
    for (const action of ['update', 'reconnect'] as const) {
      const c = connectionConfirm(action, 'Capital One');
      expect(c.danger).toBe(false);
      expect(c.title).toContain('Capital One');
      expect(c.body.join(' ')).toMatch(/keeps the same connection/);
    }
  });

  it('keeps the "Update sharing" label the Investments page tells people to tap', () => {
    expect(connectionConfirm('update', 'Fidelity').label).toBe('Update sharing');
  });
});
