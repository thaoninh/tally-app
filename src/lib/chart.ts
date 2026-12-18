/** The lowest and highest value, for a chart's min/max labels; null with no points. */
export function extent(values: readonly number[]): { min: number; max: number } | null {
  if (values.length === 0) return null;
  let min = values[0]!;
  let max = values[0]!;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

/**
 * The y-axis ticks for a small line chart: just its low and high, so the reader sees the range without
 * a grid. A flat line gets one tick.
 */
export function minMaxTicks(values: readonly number[]): number[] {
  const e = extent(values);
  if (!e) return [];
  return e.min === e.max ? [e.min] : [e.min, e.max];
}

/** A screen-reader summary of a series over time: "from X in Jan 2026 to Y in Dec 2026; low A, high B". */
export function seriesSummary(points: readonly { label: string; value: number }[], format: (v: number) => string): string {
  const e = extent(points.map((p) => p.value));
  if (!e || points.length === 0) return 'no data';
  const first = points[0]!;
  const last = points.at(-1)!;
  return `from ${format(first.value)} in ${first.label} to ${format(last.value)} in ${last.label}; low ${format(e.min)}, high ${format(e.max)}`;
}
