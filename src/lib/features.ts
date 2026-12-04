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
  { key: 'bugReports', label: 'Bug reporting', hint: 'The Report a bug button and the Bug reports page.', defaultOn: true },
  {
    key: 'assistant',
    label: 'Ask Tally',
    hint: 'Type what to change, like “income of $400 on Nov 20”, and confirm what Tally fills in.',
    defaultOn: false,
  },
  {
    key: 'agent',
    label: 'Tally agent',
    hint: 'Tally opens to a chat. Ask about your money and it answers with a short summary and the part of Tally to look at. Uses Gemini.',
    defaultOn: false,
  },
] as const;

export type FeatureKey = (typeof FEATURES)[number]['key'];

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
