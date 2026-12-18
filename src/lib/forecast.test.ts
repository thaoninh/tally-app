import { describe, expect, it } from 'vitest';
import { checkEvent, checkPlan, DEFAULT_PLAN, firstForecastYear, forecastBasis, monthlyAverageCaption, planChanges, planWarnings, readEventDraft, readPlanNumber, runForecast, type ForecastStart } from './forecast';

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

describe('plan numbers', () => {
  it('keeps decimals (7.1 stays 7.1, not 71)', () => {
    expect(readPlanNumber('investReturnPct', '7.1')).toEqual({ value: 7.1, error: null });
    expect(readPlanNumber('investReturnPct', '7.')).toEqual({ value: 7, error: null });
    expect(readPlanNumber('investReturnPct', '.5')).toEqual({ value: 0.5, error: null });
    expect(readPlanNumber('investReturnPct', '6.5%')).toEqual({ value: 6.5, error: null });
    expect(readPlanNumber('investReturnPct', '-3')).toEqual({ value: -3, error: null });
  });

  it('refuses numbers outside the limits with a message', () => {
    expect(readPlanNumber('investReturnPct', '71')).toEqual({ value: null, error: 'Investment return must be between -50% and 30%.' });
    expect(readPlanNumber('inflationPct', '-1').error).toBe('Spending rises must be between 0% and 20%.');
    expect(readPlanNumber('inflationPct', '21').error).toBe('Spending rises must be between 0% and 20%.');
    expect(readPlanNumber('years', '81').error).toBe('Years to show must be between 1 and 80.');
    expect(readPlanNumber('years', '2.5').error).toBe('Years to show: enter a whole number.');
    expect(readPlanNumber('raisePct', 'abc').error).toBe('Yearly raise: enter a number, like 7.5.');
    expect(readPlanNumber('raisePct', '').error).toBe('Enter yearly raise.');
    // Your age may be left empty.
    expect(readPlanNumber('currentAge', '')).toEqual({ value: null, error: null });
  });

  it('warns about allowed but unusual assumptions', () => {
    expect(planWarnings(DEFAULT_PLAN)).toEqual([]);
    const w = planWarnings({ ...DEFAULT_PLAN, investReturnPct: 15, currentAge: 65, retireAge: 60 });
    expect(w[0]).toMatch(/^Investment return of 15% is higher than usual/);
    expect(w[1]).toMatch(/starts in retirement/);
  });
});

describe('life events', () => {
  const draft = { label: '🚗 New car', year: '2028', kind: 'once' as const, direction: 'out' as const, amount: '40,000.50', endYear: '' };

  it('reads the form into cents with whole-number math', () => {
    expect(readEventDraft(draft, 2026)).toEqual({ event: { label: '🚗 New car', year: 2028, kind: 'once', amountCents: -4_000_050, endYear: null } });
    expect(readEventDraft({ ...draft, direction: 'in', amount: '0.1' }, 2026)).toMatchObject({ event: { amountCents: 10 } });
  });

  it('refuses past years, negative and zero amounts, with a message', () => {
    expect(readEventDraft({ ...draft, year: '2020' }, 2026)).toEqual({ error: 'The forecast starts in 2026, so use 2026 or later.' });
    expect(readEventDraft({ ...draft, year: '2200' }, 2026)).toEqual({ error: 'Pick a year up to 2106.' });
    expect(readEventDraft({ ...draft, amount: '-500' }, 2026)).toEqual({ error: 'Enter the amount without a minus sign, then choose Money in or Money out.' });
    expect(readEventDraft({ ...draft, amount: '0' }, 2026)).toEqual({ error: 'Enter an amount above zero.' });
    expect(readEventDraft({ ...draft, amount: '1.234' }, 2026)).toMatchObject({ error: expect.stringMatching(/as a number/) });
    expect(readEventDraft({ ...draft, label: ' ' }, 2026)).toEqual({ error: 'Give the event a name.' });
    expect(readEventDraft({ ...draft, kind: 'monthly', endYear: '2027' }, 2026)).toEqual({ error: '“Until” must be 2028 or later.' });
    expect(readEventDraft({ ...draft, amount: '200000000' }, 2026)).toEqual({ error: 'The amount must be $100,000,000.00 or less.' });
  });

  it('checks the same rules on events the server gets', () => {
    expect(checkEvent({ label: 'x', year: 2026, kind: 'once', amountCents: 1, endYear: null }, 2026)).toBeNull();
    expect(checkEvent({ label: 'x', year: 2026, kind: 'once', amountCents: 1, endYear: 2030 }, 2026)).toBe('Only a monthly event has an end year.');
  });
});

describe('checkPlan', () => {
  const car = { id: 'a', label: 'Car', year: 2025, kind: 'once' as const, amountCents: -1_000_00, endYear: null };

  it('lets a saved event keep a year that has passed, but refuses a new one', () => {
    const saved = { ...DEFAULT_PLAN, events: [car] };
    expect(checkPlan(saved, saved, 2026)).toEqual([]);
    expect(checkPlan({ ...DEFAULT_PLAN, events: [car] }, DEFAULT_PLAN, 2026)).toEqual(['Car: The forecast starts in 2026, so use 2026 or later.']);
    // Changing the saved event's amount makes it a new one, so its year is checked again.
    expect(checkPlan({ ...DEFAULT_PLAN, events: [{ ...car, amountCents: -2_000_00 }] }, saved, 2026)).toHaveLength(1);
  });

  it('refuses numbers outside the limits', () => {
    expect(checkPlan({ ...DEFAULT_PLAN, investReturnPct: 71 }, DEFAULT_PLAN, 2026)).toEqual(['Investment return must be between -50% and 30%.']);
  });
});

describe('planChanges', () => {
  it('lists each difference in words', () => {
    const saved = { ...DEFAULT_PLAN, currentAge: 40, investReturnPct: 7, inflationPct: 5, events: [{ id: 'a', label: 'Car', year: 2028, kind: 'once' as const, amountCents: -1, endYear: null }] };
    expect(planChanges(saved, DEFAULT_PLAN)).toEqual(['Your age 40 → blank', 'Investment return 7% → 6%', 'Spending rises 5% → 3%', 'Removed: Car (2028)']);
    expect(planChanges(saved, saved)).toEqual([]);
    // The same event with its keys in another order (as the database returns it) is not a change.
    const reordered = { ...saved, events: [{ endYear: null, amountCents: -1, kind: 'once' as const, year: 2028, label: 'Car', id: 'a' }] };
    expect(planChanges(saved, reordered)).toEqual([]);
    expect(planChanges(saved, { ...saved, events: [{ ...saved.events[0]!, amountCents: -2 }] })).toEqual(['Changed: Car (2028)']);
    expect(planChanges(DEFAULT_PLAN, { ...DEFAULT_PLAN, spendingCents: 5_000_00 })).toEqual(['Spending recent average → $5,000.00/mo']);
  });
});

describe('firstForecastYear', () => {
  it('is this year, or next year in December (the forecast starts next month)', () => {
    expect(firstForecastYear('2026-06-15')).toBe(2026);
    expect(firstForecastYear('2026-12-17')).toBe(2027);
  });
});

describe('forecastBasis', () => {
  it('says which balances and months the starting point comes from', () => {
    expect(forecastBasis('2027-01-05', { first: '2026-07', last: '2026-12', months: 6 })).toMatch(/^Starts from your balances on Jan 5, 2027 and your average month over Jul–Dec 2026 \(6 months with data,/);
    expect(forecastBasis('2027-02-01', { first: '2026-08', last: '2027-01', months: 1 })).toContain('over Aug 2026–Jan 2027 (1 month with data,');
  });
});

describe('monthlyAverageCaption', () => {
  const averaged = { first: '2026-06', last: '2026-11', months: 6 };
  it('names the months the gray number averages and its exact amount', () => {
    expect(monthlyAverageCaption(averaged, 851234, true)).toBe('Blank uses your average month, Jun–Nov 2026: $8,512.34');
    expect(monthlyAverageCaption(averaged, 851234, false)).toBe('Your average month, Jun–Nov 2026: $8,512.34');
  });

  it('says so when only some of those months had data', () => {
    expect(monthlyAverageCaption({ ...averaged, months: 3 }, 450000, true)).toBe('Blank uses your average month, Jun–Nov 2026 (3 months with data): $4,500.00');
    expect(monthlyAverageCaption({ first: '2026-08', last: '2027-01', months: 1 }, 100, true)).toBe('Blank uses your average month, Aug 2026–Jan 2027 (1 month with data): $1.00');
  });
});
