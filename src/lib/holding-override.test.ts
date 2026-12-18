import { describe, expect, it } from 'vitest';
import { applyOverride, costBasisCents, costToSave } from './holding-override';

const holding = { quantity: 284.619, price: 74.91, valueCents: 2_132_080, costBasisCents: 1_700_029 };
const saved = { plaidQuantity: 284.619, plaidCostBasisCents: 1_700_029 };

describe('applyOverride', () => {
  it('leaves a holding with no edit alone', () => {
    expect(applyOverride(holding, null)).toEqual({ ...holding, edited: null });
  });

  it('ignores an edit once the brokerage numbers change', () => {
    expect(applyOverride({ ...holding, quantity: 200 }, { ...saved, quantity: 100, costBasisCents: null }).edited).toBeNull();
    expect(applyOverride({ ...holding, costBasisCents: null }, { ...saved, quantity: 100, costBasisCents: null }).edited).toBeNull();
  });

  it('rounds the new value to cents', () => {
    expect(applyOverride(holding, { ...saved, quantity: 100.333, costBasisCents: null }).valueCents).toBe(751_595);
  });
});

describe('costBasisCents', () => {
  it('takes a total as is, or multiplies the cost per share', () => {
    expect(costBasisCents({ totalCents: 1_700_000 }, 10)).toBe(1_700_000);
    expect(costBasisCents({ perShare: 59.73 }, 284.619)).toBe(1_700_029);
  });
});

describe('costToSave', () => {
  it('keeps the last known cost when the brokerage sends none for the same shares', () => {
    expect(costToSave({ quantity: 10, costBasisCents: 50_000 }, { quantity: 10.0000001, costBasisCents: null })).toEqual({ costBasisCents: 50_000, kept: true });
  });
  it('takes a new cost, leaves a changed share count unknown, and has nothing to keep for a new holding', () => {
    expect(costToSave({ quantity: 10, costBasisCents: 50_000 }, { quantity: 10, costBasisCents: 52_000 })).toEqual({ costBasisCents: 52_000, kept: false });
    expect(costToSave({ quantity: 10, costBasisCents: 50_000 }, { quantity: 12, costBasisCents: null })).toEqual({ costBasisCents: null, kept: false });
    expect(costToSave(undefined, { quantity: 12, costBasisCents: null })).toEqual({ costBasisCents: null, kept: false });
    expect(costToSave({ quantity: 12, costBasisCents: null }, { quantity: 12, costBasisCents: null })).toEqual({ costBasisCents: null, kept: false });
  });
});
