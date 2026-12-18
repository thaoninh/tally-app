import { describe, expect, it } from 'vitest';
import { connectionConfirm } from './connection-actions';
import { REMOVE_WORD, typedMatches, typeToConfirmFor } from './type-to-confirm';

describe('typeToConfirmFor', () => {
  it('uses a short, plain name as typed', () => {
    expect(typeToConfirmFor('Chase')).toBe('Chase');
    expect(typeToConfirmFor('  Capital   One ')).toBe('Capital One');
    expect(typeToConfirmFor('Bank of America')).toBe('Bank of America');
    expect(typeToConfirmFor("Macy's")).toBe("Macy's");
  });

  it('falls back to REMOVE for a missing, long or hard-to-type name', () => {
    expect(typeToConfirmFor(null)).toBe(REMOVE_WORD);
    expect(typeToConfirmFor('')).toBe(REMOVE_WORD);
    expect(typeToConfirmFor('X')).toBe(REMOVE_WORD);
    expect(typeToConfirmFor('Charles Schwab Investments & Retirement')).toBe(REMOVE_WORD);
    expect(typeToConfirmFor('Fidelity (NetBenefits)')).toBe(REMOVE_WORD);
  });
});

describe('connectionConfirm remove', () => {
  it('asks for the institution name to be typed, and only when removing', () => {
    expect(connectionConfirm('remove', 'Chase').typeToConfirm).toBe('Chase');
    expect(connectionConfirm('remove', 'Fidelity (NetBenefits)').typeToConfirm).toBe(REMOVE_WORD);
    expect(connectionConfirm('update', 'Chase').typeToConfirm).toBeUndefined();
    expect(connectionConfirm('reconnect', 'Chase').typeToConfirm).toBeUndefined();
  });

  it('keeps the menu item and confirm button labelled "Remove connection"', () => {
    const c = connectionConfirm('remove', 'Chase');
    expect(c.label).toBe('Remove connection');
    expect(c.confirmLabel).toBe('Remove connection');
  });
});

describe('typedMatches', () => {
  it('ignores case and surrounding spaces, nothing else', () => {
    expect(typedMatches(' chase ', 'Chase')).toBe(true);
    expect(typedMatches('remove', REMOVE_WORD)).toBe(true);
    expect(typedMatches('Chas', 'Chase')).toBe(false);
    expect(typedMatches('', 'Chase')).toBe(false);
  });
});
