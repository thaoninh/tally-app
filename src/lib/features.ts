/**
 * Parts of Tally each person can turn on or off in Settings → Features. Until a person chooses, each
 * feature follows its `defaultOn`. A feature added here later must have `defaultOn: false`, so it starts
 * off for everyone until they turn it on. To add one: give it a key here, then hide its links with
 * `useFeature` (client) or `features.has` (server) and guard its page with `FeatureOff`.
 */
export const FEATURES = [
  { key: 'news', label: 'News feed', hint: 'Your day and week in money, what to watch, and headlines on what you hold.', defaultOn: false },
  { key: 'investmentWatch', label: 'Investment watch on Home', hint: 'Live prices for what you hold and your watchlist.', defaultOn: true },
  { key: 'forecast', label: 'Forecast', hint: 'Where your money is headed over the coming years.', defaultOn: true },
  { key: 'receipts', label: 'Receipts', hint: 'Scan a receipt and split its charge by category.', defaultOn: false },
  { key: 'statements', label: 'Statement import', hint: 'Import statements for cards Plaid can’t connect.', defaultOn: false },
  {
    key: 'cardReview',
    label: 'Card fees vs. benefits',
    hint: 'Whether each credit card’s annual fee is covered by the benefits you used, with ideas from AI.',
    defaultOn: false,
  },
  // Reports go to whoever builds this Tally, so a copy made with the installer doesn't have it.
  { key: 'bugReports', label: 'Bug reporting', hint: 'The Report a bug button and the Bug reports page.', defaultOn: true, ownTallyOnly: true },
  {
    key: 'assistant',
    label: 'Ask Tally',
    hint: 'Ask about your money, like “What’s my net worth?”, or type what to change, like “income of $400 on Nov 20”, and confirm what Tally fills in.',
    defaultOn: false,
    needsGemini: true,
  },
  {
    key: 'agent',
    label: 'Tally agent',
    hint: 'Tally opens to a chat. Ask about your money and it answers with a short summary and the part of Tally to look at. Uses Gemini.',
    defaultOn: false,
    needsGemini: true,
  },
] as const;

export type FeatureKey = (typeof FEATURES)[number]['key'];
type Feature = (typeof FEATURES)[number];

/** What this Tally has: a Gemini key, and whether it is a copy made with the installer. */
export type FeatureSetup = { gemini: boolean; selfHosted: boolean };

/** Shown on a feature that can't be turned on until a Gemini API key is set up. */
export const NEEDS_GEMINI = 'This feature can only be turned on once a Gemini API key is set up.';

/** Whether this Tally offers the feature at all: copies made with the installer have no bug reporting. */
export const isOffered = (f: Feature, setup: FeatureSetup): boolean => !(setup.selfHosted && 'ownTallyOnly' in f && f.ownTallyOnly);

/** Why the feature can't be on here, or null when it can: not offered, or it needs a Gemini key that isn't set up. */
export function featureBlock(f: Feature, setup: FeatureSetup): 'not-offered' | 'needs-gemini' | null {
  if (!isOffered(f, setup)) return 'not-offered';
  if ('needsGemini' in f && f.needsGemini && !setup.gemini) return 'needs-gemini';
  return null;
}

/** The features Settings → Features lists on this Tally. */
export const offeredFeatures = (setup: FeatureSetup): Feature[] => FEATURES.filter((f) => isOffered(f, setup));

/** Only the features that can be on here: whatever a person chose, a blocked feature stays off. */
export function usableFeatures(on: Iterable<string>, setup: FeatureSetup): Set<FeatureKey> {
  const set = new Set(on);
  return new Set(FEATURES.filter((f) => set.has(f.key) && featureBlock(f, setup) === null).map((f) => f.key));
}

const KEYS = new Set<string>(FEATURES.map((f) => f.key));

export const isFeatureKey = (key: string): key is FeatureKey => KEYS.has(key);

/**
 * Which features are on. A person's own choice wins (`enabled` = turned on, `disabled` = turned off);
 * a feature they never chose follows its `defaultOn`. Unknown keys are ignored.
 */
export function enabledFeatures(
  enabled: readonly string[] | null | undefined,
  disabled: readonly string[] | null | undefined,
): Set<FeatureKey> {
  const on = new Set(enabled ?? []);
  const off = new Set(disabled ?? []);
  return new Set(FEATURES.filter((f) => on.has(f.key) || (!off.has(f.key) && f.defaultOn)).map((f) => f.key));
}

/** The keys to store for a set of chosen-on features: every known feature lands in exactly one list. */
export function featureChoices(on: Iterable<string>): { enabled: FeatureKey[]; disabled: FeatureKey[] } {
  const set = new Set(on);
  return {
    enabled: FEATURES.map((f) => f.key).filter((k) => set.has(k)),
    disabled: FEATURES.map((f) => f.key).filter((k) => !set.has(k)),
  };
}
