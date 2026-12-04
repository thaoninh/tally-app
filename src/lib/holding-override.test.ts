import { describe, expect, it } from 'vitest';
import { applyOverride, costBasisCents } from './holding-override';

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
