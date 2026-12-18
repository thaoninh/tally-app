/**
 * Finding a rule in Settings → Rules (QA 2026-12-17 #16): there can be a hundred or more, so the
 * list filters by what you type, matching the text a rule looks for, its category, or its account.
 */
export type RuleSearchRow = { match: string; categoryName: string; accountName: string | null };

export function filterRules<R extends RuleSearchRow>(rules: R[], query: string): R[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rules;
  return rules.filter((r) => {
    const text = `${r.match} ${r.categoryName} ${r.accountName ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Why a rule's text can't be saved, or null. */
export function ruleTextProblem(match: string): string | null {
  const text = match.trim();
  if (text.length < 2) return 'Type at least two letters to match';
  if (text.length > 100) return 'Keep it under 100 letters';
  return null;
}
