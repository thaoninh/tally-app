/**
 * The "Savings last" tile's value: the year savings run out, or the plan's last year when they never
 * do. Short enough to fit a half-width tile on a 390px phone without "…" (it was "Through the plan",
 * shown as "Through the pl…").
 */
export function savingsLastLabel(runsOutYear: number | null, lastYear: number): string {
  return runsOutYear ? `Until ${runsOutYear}` : `Through ${lastYear}`;
}
