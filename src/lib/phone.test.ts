import { describe, expect, it } from 'vitest';
import { formatPhone, toE164 } from './phone';

describe('phone numbers', () => {
  it('accepts the usual ways of typing a US number', () => {
    for (const typed of ['(415) 555-0123', '415.555.0123', '4155550123', '1-415-555-0123', '+1 415 555 0123']) {
      expect(toE164(typed)).toBe('+14155550123');
    }
    expect(toE164('+44 20 7946 0958')).toBe('+442079460958');
  });

  it('rejects things that are not phone numbers', () => {
    for (const typed of ['', '   ', '555-0123', '12345678901234567', 'call me']) expect(toE164(typed)).toBeNull();
  });

  it('shows US numbers in the familiar format', () => {
    expect(formatPhone('+14155550123')).toBe('(415) 555-0123');
    expect(formatPhone('+442079460958')).toBe('+442079460958');
  });
});
