import { describe, expect, it } from 'vitest';
import { encodeEvent, eventReader, type AgentEvent } from './events';
import { thin } from './panels';

describe('agent events', () => {
  it('reads events split anywhere across chunks', () => {
    const got: AgentEvent[] = [];
    const reader = eventReader((e) => got.push(e));
    const text = encodeEvent({ type: 'step', id: 0, label: 'Reading' }) + 'not json\n' + encodeEvent({ type: 'text', text: 'Hi\nthere' });
    for (let i = 0; i < text.length; i += 7) reader.push(text.slice(i, i + 7));
    reader.end();
    expect(got).toEqual([
      { type: 'step', id: 0, label: 'Reading' },
      { type: 'text', text: 'Hi\nthere' },
    ]);
  });
});

describe('thin', () => {
  it('keeps the first and last point and at most max', () => {
    const pts = Array.from({ length: 250 }, (_, i) => i);
    const out = thin(pts, 40);
    expect(out).toHaveLength(40);
    expect(out[0]).toBe(0);
    expect(out.at(-1)).toBe(249);
    expect(thin([1, 2, 3], 40)).toEqual([1, 2, 3]);
  });
});
