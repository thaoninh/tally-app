import { describe, expect, it } from 'vitest';
import { keyFromHash } from './setup-link';

describe('keyFromHash', () => {
  it('reads the key the install page put after the #', () => {
    expect(keyFromHash('#key=Fq9NF_abc-123')).toBe('Fq9NF_abc-123');
    expect(keyFromHash('key=Fq9NF_abc-123')).toBe('Fq9NF_abc-123');
    expect(keyFromHash('#key=a%2Bb')).toBe('a+b');
  });

  it('is empty when there is no key', () => {
    expect(keyFromHash('')).toBe('');
    expect(keyFromHash('#')).toBe('');
    expect(keyFromHash('#household')).toBe('');
    expect(keyFromHash('#key=')).toBe('');
  });

  it('never returns more than a key could be', () => {
    expect(keyFromHash('#key=' + 'x'.repeat(500))).toHaveLength(200);
  });
});
