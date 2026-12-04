import { describe, expect, it } from 'vitest';
import { incomeDates } from './income';

describe('income schedule', () => {
  it('every two weeks from the first deposit', () => {
    expect(incomeDates({ frequency: 'biweekly', startDate: '2026-10-02', endDate: null }, '2026-11-01', '2026-11-30')).toEqual(['2026-11-13', '2026-11-27']);
  });
  it('stops after the end date and never starts before the first deposit', () => {
    const s = { frequency: 'weekly' as const, startDate: '2026-11-06', endDate: '2026-11-20' };
    expect(incomeDates(s, '2026-11-01', '2026-12-31')).toEqual(['2026-11-06', '2026-11-13', '2026-11-20']);
  });
  it('twice a month on the 15th and the last day', () => {
    expect(incomeDates({ frequency: 'semimonthly', startDate: '2026-01-15', endDate: null }, '2026-02-01', '2026-02-28')).toEqual(['2026-02-15', '2026-02-28']);
  });
  it('monthly keeps the day, clamped to short months; quarterly and yearly skip months', () => {
    expect(incomeDates({ frequency: 'monthly', startDate: '2026-01-31', endDate: null }, '2026-02-01', '2026-03-31')).toEqual(['2026-02-28', '2026-03-31']);
    expect(incomeDates({ frequency: 'quarterly', startDate: '2026-01-10', endDate: null }, '2026-01-01', '2026-12-31')).toEqual(['2026-01-10', '2026-04-10', '2026-07-10', '2026-10-10']);
    expect(incomeDates({ frequency: 'yearly', startDate: '2025-03-01', endDate: null }, '2026-01-01', '2026-12-31')).toEqual(['2026-03-01']);
  });
});
