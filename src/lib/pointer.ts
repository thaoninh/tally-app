/**
 * Whether a hover effect should follow the pointer: only a mouse (or pen) really hovers. A tap on a
 * phone sends a made-up mouseenter just before its click; a hover effect that changes the page then
 * makes iOS treat the tap as a hover and drop the click, so a tap on a chart slice or its line only
 * highlighted it instead of opening it (QA 2026-12-18). `null` = no pointer seen yet (a mouse).
 */
export function hoverFollows(lastPointerType: string | null): boolean {
  return lastPointerType === null || lastPointerType === 'mouse' || lastPointerType === 'pen';
}
