/**
 * Which edges of a sideways-scrolling row have more to see beyond them, for ScrollRow's fades.
 * `start` is true at the very start (nothing hidden to the left), `end` at the very end or when
 * everything fits (nothing hidden to the right). One pixel of slack covers fractional widths.
 */
export function scrollEdges(scrollLeft: number, clientWidth: number, scrollWidth: number): { start: boolean; end: boolean } {
  return { start: scrollLeft <= 1, end: scrollLeft + clientWidth >= scrollWidth - 1 };
}

/**
 * Where a tap on a row's "more" arrow scrolls to: most of a screen further, keeping a sliver of what
 * was already showing so the eye can follow, and never past the end.
 */
export function nextScrollLeft(scrollLeft: number, clientWidth: number, scrollWidth: number): number {
  const max = Math.max(0, scrollWidth - clientWidth);
  return Math.min(max, Math.max(0, scrollLeft) + Math.round(clientWidth * 0.8));
}

/**
 * For a table with a sticky first column and equal-width columns after it (Forecast's Milestones):
 * the empty space to leave after the last column so the scroll's far end is a column edge too
 * (QA 2026-12-18 F3: the end stopped 10px past an edge, so "Investments" showed as "vestments"
 * under the Year column). Snap points are every column width; with this, the end is one of them.
 * Null when every column fits, so nothing scrolls.
 */
export function snapTail(clientWidth: number, stickyWidth: number, columnWidth: number, columns: number): number | null {
  if (columnWidth <= 0) return null;
  const visible = clientWidth - stickyWidth;
  if (stickyWidth + columns * columnWidth <= clientWidth + 0.5) return null;
  // Whole columns that fit beside the sticky one (at least one); the rest of the width stays empty at the end.
  const fit = Math.max(1, Math.floor(visible / columnWidth + 0.01));
  return Math.max(0, visible - fit * columnWidth);
}
