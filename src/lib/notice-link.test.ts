import { describe, expect, it } from 'vitest';
import { MAX_LINKED_IDS, noticeHref, parseIds, transactionsLink } from './notice-link';

describe('notification links (bug #21)', () => {
  it('links to exactly the transactions, and reads them back', () => {
    expect(transactionsLink([5, 3, 5])).toBe('/transactions?ids=5,3');
    expect(transactionsLink([])).toBe('/transactions');
    expect(parseIds('5,3, 9,x,-1,0,3')).toEqual([5, 3, 9]);
    expect(parseIds(undefined)).toEqual([]);
    expect(parseIds(Array.from({ length: 300 }, (_, i) => i + 1).join(','))).toHaveLength(MAX_LINKED_IDS);
  });

  it('sends older notices to the transactions they were about', () => {
    expect(noticeHref({ id: 4, url: '/review', tag: 'new' })).toBe('/transactions?notice=4');
    expect(noticeHref({ id: 4, url: '/transactions', tag: 'large' })).toBe('/transactions?notice=4');
    expect(noticeHref({ id: 4, url: '/transactions', tag: 'new-17' })).toBe('/transactions?ids=17');
    expect(noticeHref({ id: 4, url: '/transactions', tag: 'large-17' })).toBe('/transactions?ids=17');
    // Already linked, or not about transactions: left alone.
    expect(noticeHref({ id: 4, url: '/transactions?ids=1,2', tag: 'new' })).toBe('/transactions?ids=1,2');
    expect(noticeHref({ id: 4, url: '/review', tag: 'review' })).toBe('/review');
    expect(noticeHref({ id: 4, url: '/review', tag: 'review' })).toBe('/review');
    expect(noticeHref({ id: 4, url: '/upcoming', tag: null })).toBe('/upcoming');
  });

  it('opens the connection that needs a sign-in on its own row (QA 2026-12-18 B6)', () => {
    expect(noticeHref({ id: 4, url: '/accounts', tag: 'login-3' })).toBe('/accounts#connection-3');
    expect(noticeHref({ id: 4, url: '/accounts#connection-3', tag: 'login-3' })).toBe('/accounts#connection-3');
    expect(noticeHref({ id: 4, url: '/accounts', tag: 'login-x' })).toBe('/accounts');
  });
});
