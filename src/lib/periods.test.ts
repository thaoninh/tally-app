import { describe, expect, it } from 'vitest';
import { presetRange, rangeFromParams } from './periods';

// 2026-11-19 is a Thursday.
const today = '2026-11-19';

describe('presetRange', () => {
  it('counts today in the last 3 and 7 days', () => {
    expect(presetRange('last-3', today)).toEqual({ from: '2026-11-17', to: '2026-11-19' });
    expect(presetRange('last-7', today)).toEqual({ from: '2026-11-13', to: '2026-11-19' });
  });

  it('treats last week as the previous Monday to Sunday', () => {
    expect(presetRange('last-week', today)).toEqual({ from: '2026-11-09', to: '2026-11-15' });
    expect(presetRange('last-week', '2026-11-16')).toEqual({ from: '2026-11-09', to: '2026-11-15' }); // a Monday
    expect(presetRange('last-week', '2026-11-22')).toEqual({ from: '2026-11-09', to: '2026-11-15' }); // a Sunday
  });

  it('treats last month as the previous calendar month', () => {
    expect(presetRange('last-month', today)).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(presetRange('last-month', '2026-01-05')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(presetRange('last-month', '2028-03-31')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('crosses month and year ends', () => {
    expect(presetRange('last-7', '2027-01-02')).toEqual({ from: '2026-12-27', to: '2027-01-02' });
  });
});

describe('rangeFromParams', () => {
  it('is null with nothing set', () => {
    expect(rangeFromParams({}, today)).toBeNull();
    expect(rangeFromParams({ period: 'nonsense', from: 'bad' }, today)).toBeNull();
  });

  it('prefers a preset over from/to', () => {
    expect(rangeFromParams({ period: 'last-3', from: '2020-01-01' }, today)).toEqual({
      from: '2026-11-17',
      to: '2026-11-19',
      preset: 'last-3',
    });
  });

  it('takes a custom range, open-ended or swapped', () => {
    expect(rangeFromParams({ from: '2026-11-01' }, today)).toEqual({ from: '2026-11-01', to: '', preset: 'custom' });
    expect(rangeFromParams({ from: '2026-11-10', to: '2026-11-01' }, today)).toEqual({
      from: '2026-11-01',
      to: '2026-11-10',
      preset: 'custom',
    });
  });
});
