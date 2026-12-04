import { describe, expect, it } from 'vitest';
import { householdChange, householdFrom, splitEmails } from './household';

describe('household list (Settings → Household)', () => {
  it('reads a comma list, ignoring case, spaces, blanks and repeats', () => {
    expect(splitEmails(' A@x.com, b@x.com,,a@X.com ')).toEqual(['a@x.com', 'b@x.com']);
    expect(splitEmails(undefined)).toEqual([]);
  });

  it('adds the page’s people on top of the Vercel list', () => {
    const h = householdFrom({ ALLOWED_EMAILS: 'me@x.com,partner@x.com', EXTRA_EMAILS: 'friend@x.com,partner@x.com' });
    expect(h.base).toEqual(['me@x.com', 'partner@x.com']);
    expect(h.added).toEqual(['friend@x.com']);
    expect(h.all).toEqual(['me@x.com', 'partner@x.com', 'friend@x.com']);
  });

  it('uses the fallback only when ALLOWED_EMAILS is unset', () => {
    expect(householdFrom({}, 'demo@tally.local').all).toEqual(['demo@tally.local']);
    expect(householdFrom({ EXTRA_EMAILS: 'friend@x.com' }, 'demo@tally.local').all).toEqual(['demo@tally.local', 'friend@x.com']);
    expect(householdFrom({ ALLOWED_EMAILS: 'me@x.com' }, 'demo@tally.local').all).toEqual(['me@x.com']);
    expect(householdFrom({}).all).toEqual([]);
  });

  it('with the list set in Vercel, saves only the people added on top of it', () => {
    const vercelList = ['me@x.com', 'partner@x.com'];
    expect(householdChange({ me: 'me@x.com', entered: ['friend@x.com', 'partner@x.com', 'ME@x.com'], vercelList })).toEqual({
      EXTRA_EMAILS: 'friend@x.com',
    });
    // Clearing the box removes everyone added; Vercel's people stay.
    expect(householdChange({ me: 'me@x.com', entered: [], vercelList })).toEqual({ EXTRA_EMAILS: '' });
  });

  it('never locks out the person saving', () => {
    // Someone who was added on the page (not in Vercel's list) keeps their own access.
    const change = householdChange({ me: 'Friend@x.com', entered: ['other@x.com'], vercelList: ['me@x.com'] });
    expect(change).toEqual({ EXTRA_EMAILS: 'friend@x.com,other@x.com' });
    expect(householdFrom({ ALLOWED_EMAILS: 'me@x.com', ...change }).all).toContain('friend@x.com');
    // An installer copy saves the whole list, with the person saving first.
    expect(householdChange({ me: 'me@x.com', entered: ['partner@x.com', 'me@x.com'], vercelList: null })).toEqual({
      ALLOWED_EMAILS: 'me@x.com,partner@x.com',
      EXTRA_EMAILS: '',
    });
  });
});
