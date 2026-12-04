import { describe, expect, it } from 'vitest';
import { BUG_STATUSES } from '@/db/schema';
import { BUG_STATUS_COLORS, BUG_STATUS_LABELS, bugPreview } from './bugs';

describe('bug status colors', () => {
  it('tints New red, WIP yellow and Fixed green', () => {
    expect(BUG_STATUS_COLORS).toEqual({ new: 'var(--neg)', wip: 'var(--yellow)', fixed: 'var(--pos)' });
  });

  it('has a color and label for every status', () => {
    for (const s of BUG_STATUSES) {
      expect(BUG_STATUS_COLORS[s]).toBeTruthy();
      expect(BUG_STATUS_LABELS[s]).toBeTruthy();
    }
  });
});

describe('bugPreview', () => {
  it('uses the first non-blank line', () => {
    expect(bugPreview('\n  \n  Totals are off  \nmore detail')).toBe('Totals are off');
  });

  it('cuts a long line with an ellipsis', () => {
    const p = bugPreview('x'.repeat(300), 20);
    expect(p).toHaveLength(20);
    expect(p.endsWith('…')).toBe(true);
  });

  it('keeps a short line and handles an empty description', () => {
    expect(bugPreview('Short', 20)).toBe('Short');
    expect(bugPreview('')).toBe('');
  });
});
