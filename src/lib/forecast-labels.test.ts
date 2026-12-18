import { describe, expect, it } from 'vitest';
import { savingsLastLabel } from './forecast-labels';

describe('savingsLastLabel', () => {
  it('names the year savings run out', () => {
    expect(savingsLastLabel(2041, 2056)).toBe('Until 2041');
  });

  it('names the last year shown when they last the whole plan, short enough for a phone tile', () => {
    expect(savingsLastLabel(null, 2056)).toBe('Through 2056');
    // A half-width tile at 390px holds about 13 characters at the tile's size.
    expect(savingsLastLabel(null, 2056).length).toBeLessThanOrEqual(13);
  });
});
