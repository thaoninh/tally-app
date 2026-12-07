import { describe, expect, it } from 'vitest';
import { enabledFeatures, featureBlock, featureChoices, FEATURES, offeredFeatures, usableFeatures } from './features';

describe('features', () => {
  it('starts with only the default-on features when nothing is chosen', () => {
    const defaults = FEATURES.filter((f) => f.defaultOn).map((f) => f.key);
    expect([...enabledFeatures(null, null)]).toEqual(defaults);
    expect([...enabledFeatures([], [])]).toEqual(defaults);
    expect(defaults).toEqual(['investmentWatch', 'forecast', 'bugReports']);
  });

  it('lets a person turn features on and off, ignoring unknown keys', () => {
    const on = enabledFeatures(['news', 'gone'], ['bugReports', 'nope']);
    expect(on.has('news')).toBe(true);
    expect(on.has('bugReports')).toBe(false);
    expect(on.has('forecast')).toBe(true);
    expect(on.has('receipts')).toBe(false);
  });

  it('keeps a feature they never chose at its default (a new feature starts off)', () => {
    // Saved before 'receipts' existed: receipts is in neither list.
    const on = enabledFeatures(['news', 'forecast'], ['investmentWatch', 'bugReports']);
    expect(on.has('receipts')).toBe(false);
    expect(on.has('statements')).toBe(false);
    expect(on.has('assistant')).toBe(false);
    expect(on.has('agent')).toBe(false);
  });

  it('stores every known feature in exactly one list, in list order', () => {
    expect(featureChoices(['bugReports', 'nope', 'news', 'news'])).toEqual({
      enabled: ['news', 'bugReports'],
      disabled: ['investmentWatch', 'forecast', 'receipts', 'statements', 'cardReview', 'assistant', 'agent'],
    });
  });

  const own = { gemini: true, selfHosted: false };
  const copyWithoutGemini = { gemini: false, selfHosted: true };
  const byKey = (key: string) => FEATURES.find((f) => f.key === key)!;

  it('leaves bug reporting out of a copy made with the installer, and keeps it in your own Tally', () => {
    expect(offeredFeatures(own).map((f) => f.key)).toContain('bugReports');
    expect(offeredFeatures(copyWithoutGemini).map((f) => f.key)).not.toContain('bugReports');
    expect(featureBlock(byKey('bugReports'), { gemini: true, selfHosted: true })).toBe('not-offered');
    // Even though it is on by default, a copy never has it on.
    expect(usableFeatures(enabledFeatures(null, null), copyWithoutGemini).has('bugReports')).toBe(false);
  });

  it('greys out Ask Tally and the Tally agent until a Gemini key is set up, and only those', () => {
    const needs = FEATURES.filter((f) => featureBlock(f, { gemini: false, selfHosted: false }) === 'needs-gemini').map((f) => f.key);
    expect(needs).toEqual(['assistant', 'agent']);
    expect(featureBlock(byKey('assistant'), own)).toBeNull();
    expect(featureBlock(byKey('agent'), { gemini: true, selfHosted: true })).toBeNull();
    // Still listed, so people can see what a key would turn on.
    expect(offeredFeatures(copyWithoutGemini).map((f) => f.key)).toEqual(expect.arrayContaining(['assistant', 'agent']));
    expect([...usableFeatures(['assistant', 'agent', 'news'], copyWithoutGemini)]).toEqual(['news']);
    expect([...usableFeatures(['assistant', 'agent', 'news'], own)]).toEqual(['news', 'assistant', 'agent']);
  });
});
