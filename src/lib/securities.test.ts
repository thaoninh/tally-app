import { describe, expect, it } from 'vitest';
import { betterSecurityName, isPlaceholderName } from './securities';

describe('isPlaceholderName', () => {
  it('spots Plaid names that only repeat the ticker and exchange', () => {
    expect(isPlaceholderName('Ant - Nasdaq', 'ANT')).toBe(true);
    expect(isPlaceholderName('ANT - NYSE', 'ANT')).toBe(true);
    expect(isPlaceholderName('ANT', 'ANT')).toBe(true);
    expect(isPlaceholderName('', 'ANT')).toBe(true);
    expect(isPlaceholderName(null, 'ANT')).toBe(true);
  });

  it('leaves real names alone', () => {
    expect(isPlaceholderName('Anthropic, PBC', 'ANT')).toBe(false);
    expect(isPlaceholderName('ServiceNow Inc', 'NOW')).toBe(false);
    // A real name that happens to contain a dash.
    expect(isPlaceholderName('Nike, Inc. - Ordinary Shares - Class B', 'NKE')).toBe(false);
    expect(isPlaceholderName('Fid Frdm Blnd 2040 T', 'FID.FRDM.BLND.2040.T')).toBe(false);
    // Another ticker's name is not a placeholder for this one.
    expect(isPlaceholderName('Ant - Nasdaq', 'NOW')).toBe(false);
  });
});

describe('betterSecurityName', () => {
  it('keeps a known real name over a placeholder', () => {
    expect(betterSecurityName('Ant - Nasdaq', 'Anthropic, PBC', 'ANT')).toBe('Anthropic, PBC');
  });
  it('takes the brokerage name when it is real or nothing better is known', () => {
    expect(betterSecurityName('Anthropic PBC', 'Anthropic, PBC', 'ANT')).toBe('Anthropic PBC');
    expect(betterSecurityName('Ant - Nasdaq', null, 'ANT')).toBe('Ant - Nasdaq');
    expect(betterSecurityName('Ant - Nasdaq', 'ANT', 'ANT')).toBe('Ant - Nasdaq');
  });
});
