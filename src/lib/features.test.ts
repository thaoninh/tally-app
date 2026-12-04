import { describe, expect, it } from 'vitest';
import { enabledFeatures, featureChoices, FEATURES } from './features';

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
});
