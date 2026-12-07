import { describe, expect, it } from 'vitest';
import { user } from '@/db/schema';
import { enabledFeatures } from '@/lib/features';
import { getColorTheme, getFeatures, getPhoneNumber, getThemeChoice, setColorTheme, setFeatures, setPhoneNumber, setThemeAppIcon } from './mutations';
import { testDb } from './test-db';

describe('feature choices', () => {
  it('start at the defaults, are saved per person and keep their other settings', async () => {
    const db = await testDb();
    await db.insert(user).values([
      { id: 'A', name: 'A', email: 'a@x.test' },
      { id: 'B', name: 'B', email: 'b@x.test' },
    ]);
    const defaults = enabledFeatures(null, null);
    expect(await getFeatures(db, 'A')).toEqual(defaults);

    await setPhoneNumber(db, 'A', '4155550123');
    expect(await setFeatures(db, 'A', ['receipts', 'news', 'unknown'])).toEqual(['news', 'receipts']);

    const a = await getFeatures(db, 'A');
    expect([...a]).toEqual(['news', 'receipts']);
    expect(await getFeatures(db, 'B')).toEqual(defaults);
    expect(await getPhoneNumber(db, 'A')).toBe('+14155550123');

    // Turning everything off sticks, even for default-on features.
    await setFeatures(db, 'A', []);
    expect((await getFeatures(db, 'A')).size).toBe(0);
  });
});

describe('features this Tally can’t have', () => {
  it('are never saved or read as on: Gemini ones without a key, bug reporting on an installer copy', async () => {
    const db = await testDb();
    await db.insert(user).values([{ id: 'A', name: 'A', email: 'a@x.test' }]);
    const noKey = { gemini: false, selfHosted: true };
    expect(await setFeatures(db, 'A', ['assistant', 'agent', 'bugReports', 'news'], noKey)).toEqual(['news']);
    expect([...(await getFeatures(db, 'A', noKey))]).toEqual(['news']);

    // Chosen on while a key was set up, then the key went away: it reads as off.
    const withKey = { gemini: true, selfHosted: false };
    await setFeatures(db, 'A', ['assistant', 'bugReports'], withKey);
    expect([...(await getFeatures(db, 'A', withKey))]).toEqual(['bugReports', 'assistant']);
    expect([...(await getFeatures(db, 'A', noKey))]).toEqual([]);
  });
});

describe('color theme', () => {
  it('starts teal, is saved per person and keeps their other settings', async () => {
    const db = await testDb();
    await db.insert(user).values([
      { id: 'A', name: 'A', email: 'a@x.test' },
      { id: 'B', name: 'B', email: 'b@x.test' },
    ]);
    expect(await getColorTheme(db, 'A')).toBe('teal');

    await setFeatures(db, 'A', ['news']);
    await setColorTheme(db, 'A', 'purple');
    expect(await getColorTheme(db, 'A')).toBe('purple');
    expect(await getColorTheme(db, 'B')).toBe('teal');
    expect([...(await getFeatures(db, 'A'))]).toEqual(['news']);

    await setColorTheme(db, 'A', 'gold');
    expect(await getColorTheme(db, 'A')).toBe('gold');
  });

  it('only goes on the app icon when that is turned on, and keeps the theme', async () => {
    const db = await testDb();
    await db.insert(user).values([{ id: 'A', name: 'A', email: 'a@x.test' }]);
    expect(await getThemeChoice(db, 'A')).toEqual({ theme: 'teal', appIcon: false });
    await setThemeAppIcon(db, 'A', true);
    await setColorTheme(db, 'A', 'unicorn');
    expect(await getThemeChoice(db, 'A')).toEqual({ theme: 'unicorn', appIcon: true });
    await setThemeAppIcon(db, 'A', false);
    expect(await getThemeChoice(db, 'A')).toEqual({ theme: 'unicorn', appIcon: false });
  });
});
