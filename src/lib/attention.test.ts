import { describe, expect, it } from 'vitest';
import { attentionBanner, connectionAnchor, connectionHref, highlightId } from './attention';

describe('needs-attention banner (QA 2026-12-18 B6)', () => {
  it('links to the broken connection’s row, not the top of Accounts', () => {
    expect(connectionAnchor(7)).toBe('connection-7');
    expect(connectionHref(7)).toBe('/accounts#connection-7');
    const banner = attentionBanner([
      { id: 2, institutionName: 'Chase', status: 'ok' },
      { id: 7, institutionName: 'Target Circle Card', status: 'login_required' },
    ]);
    expect(banner).toEqual({ text: 'Target Circle Card needs attention. Tap to reconnect.', href: '/accounts#connection-7' });
  });

  it('names every broken bank and links to the first', () => {
    expect(attentionBanner([{ id: 1, institutionName: 'Chase', status: 'ok' }])).toBeNull();
    expect(attentionBanner([])).toBeNull();
    const two = attentionBanner([
      { id: 3, institutionName: 'Bank A', status: 'error' },
      { id: 4, institutionName: 'Bank B', status: 'login_required' },
      { id: 5, institutionName: 'Bank C', status: 'error' },
    ]);
    expect(two).toEqual({ text: 'Bank A, Bank B and Bank C need attention. Tap to reconnect.', href: '/accounts#connection-3' });
  });

  it('reads the #hash it highlights, ignoring anything else', () => {
    expect(highlightId('#connection-7')).toBe('connection-7');
    expect(highlightId('account-12')).toBe('account-12');
    expect(highlightId('#household')).toBeNull();
    expect(highlightId('#connection-7"><img')).toBeNull();
    expect(highlightId('#%E0%A4%A')).toBeNull();
    expect(highlightId('')).toBeNull();
  });
});
