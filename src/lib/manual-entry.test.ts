import { describe, expect, it } from 'vitest';
import { addedByLine, splitEntered } from './manual-entry';

describe('hand-entered transactions (bug #22)', () => {
  it('says who added it and when', () => {
    const at = new Date('2026-12-03T09:41:00Z');
    expect(addedByLine('Alex Salian', at, 'America/Chicago')).toBe('Added by Alex on Dec 3, 2026');
    expect(addedByLine(null, at, 'America/Chicago')).toBe('Added by hand on Dec 3, 2026');
    expect(addedByLine('  ', '2026-12-03T09:41:00Z', 'UTC')).toBe('Added by hand on Dec 3, 2026');
  });

  it('puts hand-entered rows apart from the rest, keeping order', () => {
    const rows = [
      { id: 1, source: 'plaid' },
      { id: 2, source: 'manual' },
      { id: 3, source: 'report' },
      { id: 4, source: 'manual' },
    ];
    const { entered, others } = splitEntered(rows);
    expect(entered.map((r) => r.id)).toEqual([2, 4]);
    expect(others.map((r) => r.id)).toEqual([1, 3]);
  });
});
