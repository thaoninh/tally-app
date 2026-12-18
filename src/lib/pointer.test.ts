import { describe, expect, it } from 'vitest';
import { hoverFollows } from './pointer';

describe('hoverFollows', () => {
  it('follows a mouse or pen, not a finger', () => {
    expect(hoverFollows('mouse')).toBe(true);
    expect(hoverFollows('pen')).toBe(true);
    expect(hoverFollows(null)).toBe(true);
    expect(hoverFollows('touch')).toBe(false);
  });
});
