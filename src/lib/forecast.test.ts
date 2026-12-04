import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN, runForecast, type ForecastStart } from './forecast';

const start: ForecastStart = {
  month: '2027-01',
  cashCents: 10_000_00,
  investCents: 100_000_00,
  realEstateCents: 0,
  otherDebtCents: 0,
  mortgages: [],
  jobIncomeCents: 10_000_00,
  otherIncomeCents: 0,
  spendingCents: 6_000_00,
};
const flat = { ...DEFAULT_PLAN, investReturnPct: 0, homeGrowthPct: 0, raisePct: 0, inflationPct: 0, years: 3 };

describe('forecast', () => {
  it('adds what is left over each month', () => {
    const r = runForecast(start, flat);
    expect(r.years.map((y) => y.year)).toEqual([2027, 2028, 2029]);
    expect(r.years[0]!.netWorthCents).toBe(110_000_00 + 12 * 4_000_00);
    expect(r.runsOutYear).toBeNull();
  });

  it('compounds returns', () => {
    const r = runForecast({ ...start, jobIncomeCents: 0, spendingCents: 0 }, { ...flat, investReturnPct: 10, years: 1 });
    expect(r.years[0]!.investCents).toBeCloseTo(110_000_00, -2);
  });

  it('stops job income at retirement and runs out when spending is too high', () => {
    const r = runForecast(start, { ...flat, currentAge: 58, retireAge: 60, retireSpendingPct: 100, years: 5 });
    expect(r.retireYear).toBe(2029);
    expect(r.years[2]!).toMatchObject({ retired: true, incomeCents: 0, age: 60 });
    // 110k + 2 years × 48k = 206k, then 72k a year out: gone during the 3rd year of retirement.
    expect(r.runsOutYear).toBe(2031);
  });

  it('applies life events and mortgage payoffs', () => {
    const r = runForecast(start, {
      ...flat,
      events: [
        { id: '1', label: 'Car', year: 2028, kind: 'once', amountCents: -30_000_00, endYear: null },
        { id: '2', label: 'Childcare', year: 2028, kind: 'monthly', amountCents: -1_000_00, endYear: 2028 },
      ],
    });
    const base = runForecast(start, flat);
    expect(base.years[1]!.netWorthCents - r.years[1]!.netWorthCents).toBe(30_000_00 + 12 * 1_000_00);
    expect(base.years[2]!.netWorthCents - r.years[2]!.netWorthCents).toBe(30_000_00 + 12 * 1_000_00);

    const loan = runForecast(
      { ...start, mortgages: [{ name: 'Home', balanceCents: 10_000_00, ratePercent: 0, paymentCents: 2_000_00 }] },
      flat,
    );
    expect(loan.payoffs).toEqual([{ name: 'Home', year: 2027 }]);
    // After the 5th payment the payment stops, so 7 months save 2k more.
    expect(loan.years[0]!.netWorthCents).toBe(base.years[0]!.netWorthCents + 7 * 2_000_00);
  });
});
