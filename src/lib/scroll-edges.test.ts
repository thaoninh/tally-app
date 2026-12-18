import { describe, expect, it } from 'vitest';
import { nextScrollLeft, scrollEdges, snapTail } from './scroll-edges';

describe('scrollEdges', () => {
  it('shows no hint when everything fits', () => {
    expect(scrollEdges(0, 390, 390)).toEqual({ start: true, end: true });
    expect(scrollEdges(0, 390, 200)).toEqual({ start: true, end: true });
  });

  it('hints to the right only while more is hidden there', () => {
    expect(scrollEdges(0, 358, 520)).toEqual({ start: true, end: false });
    expect(scrollEdges(80, 358, 520)).toEqual({ start: false, end: false });
    // Scrolled to the end: the right hint goes away, the left one shows.
    expect(scrollEdges(162, 358, 520)).toEqual({ start: false, end: true });
    expect(scrollEdges(161.5, 358, 520)).toEqual({ start: false, end: true });
  });
});

describe('nextScrollLeft', () => {
  it('moves most of a screen to the right, keeping a sliver of what showed', () => {
    expect(nextScrollLeft(0, 300, 1000)).toBe(240);
    expect(nextScrollLeft(240, 300, 1000)).toBe(480);
  });

  it('stops at the end', () => {
    expect(nextScrollLeft(0, 358, 520)).toBe(162);
    expect(nextScrollLeft(162, 358, 520)).toBe(162);
    expect(nextScrollLeft(0, 390, 200)).toBe(0);
  });
});

describe('snapTail (Forecast Milestones, QA 2026-12-18 F3)', () => {
  it('leaves the space that makes the far end a column edge', () => {
    // 356px wide, Year 112px, five 88px columns: two fit beside Year (176px), 68px stays empty.
    const tail = snapTail(356, 112, 88, 5)!;
    expect(tail).toBe(68);
    const max = 112 + 5 * 88 + tail - 356;
    expect(max % 88).toBe(0);
    for (const w of [328, 343, 356, 380, 396]) {
      const t = snapTail(w, 112, 88, 5)!;
      expect((112 + 5 * 88 + t - w) % 88).toBe(0);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(88);
    }
  });

  it('is null when everything fits, and keeps one column beside a wide sticky one', () => {
    expect(snapTail(700, 112, 88, 5)).toBeNull();
    expect(snapTail(552, 112, 88, 5)).toBeNull();
    expect(snapTail(150, 112, 88, 5)).toBe(0);
  });
});
