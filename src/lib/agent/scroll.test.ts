import { describe, expect, it } from 'vitest';
import { followQuestion } from './scroll';

describe('followQuestion', () => {
  it('follows the answer to the bottom while the question can still move up', () => {
    expect(followQuestion(900, 1000, 600)).toEqual({ top: 400, reached: false });
  });
  it('stops with the question at the top once the answer fills the screen', () => {
    expect(followQuestion(900, 2000, 600)).toEqual({ top: 888, reached: true });
  });
  it('never scrolls above the start', () => {
    expect(followQuestion(5, 300, 600)).toEqual({ top: 0, reached: true });
  });
});
