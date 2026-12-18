import { describe, expect, it } from 'vitest';
import { extent, minMaxTicks, seriesSummary } from './chart';

describe('chart ranges', () => {
  it('finds the low and high', () => {
    expect(extent([3, -2, 10, 4])).toEqual({ min: -2, max: 10 });
    expect(extent([])).toBeNull();
  });

  it('gives a min and a max tick, or one for a flat line', () => {
    expect(minMaxTicks([5, 1, 9])).toEqual([1, 9]);
    expect(minMaxTicks([4, 4])).toEqual([4]);
    expect(minMaxTicks([])).toEqual([]);
  });

  it('describes the series in words', () => {
    const points = [
      { label: 'Jan 2026', value: 100 },
      { label: 'Feb 2026', value: 50 },
      { label: 'Mar 2026', value: 300 },
    ];
    expect(seriesSummary(points, (v) => `${v} USD`)).toBe('from 100 USD in Jan 2026 to 300 USD in Mar 2026; low 50 USD, high 300 USD');
    expect(seriesSummary([], String)).toBe('no data');
  });
});
