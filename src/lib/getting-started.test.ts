import { describe, expect, it } from 'vitest';
import { aboutMinutes, checklist, cleanAppName, isExternal, parseEmails, STEPS, stepStatus, type ChecklistFacts } from './getting-started';

const fresh: ChecklistFacts = {
  plaidKeys: 'none',
  banks: 0,
  householdEmails: 1,
  hasPasskey: false,
  hasPush: false,
  gemini: false,
  google: false,
  marked: {},
};

describe('Getting started checklist', () => {
  it('every step says how long it takes, and every link out of the app is https', () => {
    for (const step of STEPS) {
      expect(step.minutes).toBeGreaterThan(0);
      for (const link of step.links) expect(link.href.startsWith('https://') || link.href.startsWith('/')).toBe(true);
    }
  });

  it('a fresh install has every required step left, with the minutes added up', () => {
    const list = checklist(fresh);
    const required = STEPS.filter((s) => !s.optional);
    expect(list.left).toBe(required.length);
    expect(list.minutesLeft).toBe(required.reduce((n, s) => n + s.minutes, 0));
    expect(list.optionalMinutesLeft).toBe(STEPS.filter((s) => s.optional).reduce((n, s) => n + s.minutes, 0));
    expect(list.complete).toBe(false);
  });

  it('Plaid test keys mean waiting for approval, and so does the first bank', () => {
    expect(stepStatus('plaid-keys', { ...fresh, plaidKeys: 'sandbox' })).toBe('waiting');
    expect(stepStatus('first-bank', { ...fresh, plaidKeys: 'sandbox' })).toBe('waiting');
    expect(stepStatus('plaid-keys', { ...fresh, plaidKeys: 'production' })).toBe('done');
    expect(stepStatus('first-bank', { ...fresh, plaidKeys: 'production' })).toBe('todo');
  });

  it('steps tick themselves from the app’s data', () => {
    const f = { ...fresh, plaidKeys: 'production' as const, banks: 2, householdEmails: 2, hasPasskey: true, hasPush: true };
    for (const key of ['plaid-keys', 'first-bank', 'household', 'passkey', 'notifications'] as const) {
      expect(stepStatus(key, f)).toBe('done');
    }
  });

  it('is complete once the required steps are done, whatever the optional ones', () => {
    const list = checklist({
      ...fresh,
      plaidKeys: 'production',
      banks: 1,
      hasPasskey: true,
      hasPush: true,
      marked: { 'plaid-profile': 'x', 'plaid-redirect': 'x', household: 'x', phone: 'x' },
    });
    expect(list.complete).toBe(true);
    expect(list.minutesLeft).toBe(0);
    expect(list.optionalMinutesLeft).toBeGreaterThan(0);
  });

  it('sends people to Plaid’s free trial form, not the old Production request page (bug #37)', () => {
    const links = STEPS.find((s) => s.key === 'plaid-keys')!.links.map((l) => l.href);
    expect(links).toContain('https://dashboard.plaid.com/trial-plan');
    expect(links.some((href) => href.includes('/overview/production'))).toBe(false);
  });

  it('only links that leave the app open in a new tab', () => {
    expect(isExternal('https://dashboard.plaid.com/developers/keys')).toBe(true);
    expect(isExternal('/accounts')).toBe(false);
  });

  it('writes the time left in words', () => {
    expect(aboutMinutes(0)).toBe('nothing left');
    expect(aboutMinutes(25)).toBe('about 25 min');
    expect(aboutMinutes(60)).toBe('about 1 hr');
    expect(aboutMinutes(70)).toBe('about 1 hr 10 min');
  });

  it('reads a household list in any layout and points out what isn’t an email', () => {
    expect(parseEmails('A@x.com, b@y.org\nA@x.com; c@z.io')).toEqual({ emails: ['a@x.com', 'b@y.org', 'c@z.io'], bad: [] });
    expect(parseEmails('a@x.com nope').bad).toEqual(['nope']);
  });

  it('keeps app names short and plain, and falls back to Tally', () => {
    expect(cleanAppName('  Our   <Money> ')).toBe('Our Money');
    expect(cleanAppName('')).toBe('Tally');
    expect(cleanAppName('x'.repeat(50))).toHaveLength(30);
  });
});
