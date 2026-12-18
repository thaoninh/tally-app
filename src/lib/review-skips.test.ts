import { describe, expect, it } from 'vitest';
import { prunedSkips, skippedToday, withSkip } from './review-skips';

describe('Review skips remembered for the day (polish 2026-12-18)', () => {
  it('keeps a skip through a reload the same day', () => {
    const raw = withSkip(null, '2026-12-18', 41);
    expect(skippedToday(raw, '2026-12-18')).toEqual([41]);
    expect(skippedToday(withSkip(raw, '2026-12-18', 42), '2026-12-18')).toEqual([41, 42]);
  });

  it('brings skipped ones back the next day', () => {
    const raw = withSkip(null, '2026-12-18', 41);
    expect(skippedToday(raw, '2026-12-19')).toEqual([]);
  });

  it('drops older days when it saves', () => {
    const old = JSON.stringify({ '2026-12-16': [1, 2], '2026-12-17': [3] });
    expect(JSON.parse(withSkip(old, '2026-12-18', 9))).toEqual({ '2026-12-18': [9] });
    expect(prunedSkips(old, '2026-12-18')).toBeNull();
  });

  it('forgets skips that got a category elsewhere, and nothing twice', () => {
    const raw = withSkip(withSkip(withSkip(null, '2026-12-18', 1), '2026-12-18', 2), '2026-12-18', 2);
    expect(skippedToday(raw, '2026-12-18')).toEqual([1, 2]);
    expect(JSON.parse(prunedSkips(raw, '2026-12-18', [2, 3])!)).toEqual({ '2026-12-18': [2] });
    expect(prunedSkips(raw, '2026-12-18', [5])).toBeNull();
  });

  it('treats unreadable storage as nothing skipped', () => {
    for (const raw of ['', 'not json', '[1,2]', '{"2026-12-18":"x"}', '{"2026-12-18":[0,-1,"a",1.5]}']) {
      expect(skippedToday(raw, '2026-12-18')).toEqual([]);
    }
  });
});
