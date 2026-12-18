import { describe, expect, it } from 'vitest';
import { amountTone, heroMoney, money, moneyWhole, moneyCompact, monthTick, percent, percentOf, signedMoney } from './format';

describe('heroMoney', () => {
  it('keeps cents under $10,000', () => {
    expect(heroMoney(999_999)).toBe('$9,999.99');
    expect(heroMoney(-12_345)).toBe('-$123.45');
    expect(heroMoney(0)).toBe('$0.00');
  });

  it('drops cents from $10,000 up, rounding to the nearest dollar', () => {
    expect(heroMoney(1_000_000)).toBe('$10,000');
    expect(heroMoney(123_456_789)).toBe('$1,234,568');
    expect(heroMoney(-250_000_049)).toBe('-$2,500,000');
  });

  it('leaves list amounts alone', () => {
    expect(money(123_456_789)).toBe('$1,234,567.89');
  });
});

describe('percent', () => {
  it('always shows one decimal', () => {
    expect(percent(0.125)).toBe('12.5%');
    expect(percent(0.5)).toBe('50.0%');
    expect(percent(0.12345)).toBe('12.3%');
    expect(percent(1)).toBe('100.0%');
  });

  it('signs gains and losses when asked', () => {
    expect(percent(0.031, { signed: true })).toBe('+3.1%');
    expect(percent(-0.031, { signed: true })).toBe('-3.1%');
    expect(percent(-0.031)).toBe('-3.1%');
    expect(percent(0.00001, { signed: true })).toBe('0.0%');
    expect(percent(-0.00001)).toBe('0.0%');
  });

  it('shows a dash when there is nothing to compare', () => {
    expect(percent(null)).toBe('—');
    expect(percent(Number.NaN)).toBe('—');
    expect(percent(Number.POSITIVE_INFINITY)).toBe('—');
    expect(percentOf(5, 0)).toBe('—');
  });

  it('works out shares', () => {
    expect(percentOf(1, 3)).toBe('33.3%');
    expect(percentOf(2, 3)).toBe('66.7%');
  });
});

describe('amountTone', () => {
  it('is green for money in, plain for money out, red only for warnings', () => {
    expect(amountTone(100)).toBe('text-pos');
    expect(amountTone(-100)).toBe('');
    expect(amountTone(0)).toBe('');
    expect(amountTone(-100, { warn: true })).toBe('text-neg');
    expect(amountTone(100, { warn: true })).toBe('text-pos');
  });
});

describe('monthTick', () => {
  it('adds the year only when a month shows twice (a trailing 12 months, QA 2026-12-18)', () => {
    const trailing = ['2025-12', '2026-01', '2026-11', '2026-12'];
    expect(trailing.map(monthTick(trailing))).toEqual(['Dec ’25', 'Jan', 'Nov', 'Dec ’26']);
    const year = ['2026-01', '2026-12'];
    expect(year.map(monthTick(year))).toEqual(['Jan', 'Dec']);
  });
});

describe('moneyCompact', () => {
  it('never writes a trailing .0, whatever the ICU version (Forecast hydration error)', () => {
    // Node's ICU 78 wrote "$190.0K" where browsers write "$190K"; the server and the page disagreed.
    expect(moneyCompact(19_000_000)).toBe('$190K');
    expect(moneyCompact(19_004_900)).toBe('$190K');
    expect(moneyCompact(100_000)).toBe('$1K');
    expect(moneyCompact(2_500_000_000)).toBe('$25M');
    expect(moneyCompact(1_200)).toBe('$12');
    expect(moneyCompact(0)).toBe('$0');
  });

  it('keeps one decimal when there is one, rounded half up', () => {
    expect(moneyCompact(150_000)).toBe('$1.5K');
    expect(moneyCompact(975_412)).toBe('$9.8K');
    expect(moneyCompact(630_000_000)).toBe('$6.3M');
    expect(moneyCompact(123_456_700)).toBe('$1.2M');
    expect(moneyCompact(1_234)).toBe('$12.3');
    expect(moneyCompact(1_250)).toBe('$12.5');
    expect(moneyCompact(19_005_000)).toBe('$190.1K');
  });

  it('moves up a unit when rounding reaches 1,000 of it', () => {
    expect(moneyCompact(99_999_900)).toBe('$1M');
    expect(moneyCompact(99_996)).toBe('$1K');
    expect(moneyCompact(99_940)).toBe('$999.4');
    expect(moneyCompact(150_000_000_000)).toBe('$1.5B');
  });

  it('puts the minus before the dollar sign, and never shows -$0', () => {
    expect(moneyCompact(-19_000_000)).toBe('-$190K');
    expect(moneyCompact(-150_000)).toBe('-$1.5K');
    expect(moneyCompact(-4)).toBe('$0');
  });

  it('agrees with the browser formatter, minus its trailing .0', () => {
    const intl = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
    for (const cents of [1_234, 150_000, 975_412, 19_000_000, 19_049_900, 630_000_000, 123_456_700, -19_000_000]) {
      expect(moneyCompact(cents)).toBe(intl.format(cents / 100).replace(/\.0(?=[KMBT]?$)/, ''));
    }
  });
});

describe('signedMoney (polish 2026-12-18 A3)', () => {
  it('says the direction with its sign: + in, - out, nothing for zero', () => {
    expect(signedMoney(220000)).toBe('+$2,200.00');
    expect(signedMoney(-972669)).toBe('-$9,726.69');
    expect(signedMoney(-752669)).toBe('-$7,526.69');
    expect(signedMoney(0)).toBe('$0.00');
    expect(signedMoney(-0)).toBe('$0.00');
  });

  it('drops cents from $10,000 up only for hero numbers', () => {
    expect(signedMoney(1_319_500, { hero: true })).toBe('+$13,195');
    expect(signedMoney(-1_104_798, { hero: true })).toBe('-$11,048');
    expect(signedMoney(-752669, { hero: true })).toBe('-$7,526.69');
    expect(signedMoney(-1_104_798)).toBe('-$11,047.98');
  });

  it('pairs with amountTone: green in, plain out, red only for a warning', () => {
    const shown = (cents: number, warn = false) => [signedMoney(cents), amountTone(cents, { warn })];
    expect(shown(220000)).toEqual(['+$2,200.00', 'text-pos']);
    expect(shown(-972669)).toEqual(['-$9,726.69', '']);
    expect(shown(-752669, true)).toEqual(['-$7,526.69', 'text-neg']);
  });
});

describe('money never says -$0.00 (QA D, Reports "Total spending -$0.00")', () => {
  it('writes a negated zero as plain zero', () => {
    expect(money(-0)).toBe('$0.00');
    expect(money(-0 * 5)).toBe('$0.00');
    expect(moneyWhole(-40)).toBe('$0');
    expect(signedMoney(-0)).toBe('$0.00');
    expect(heroMoney(-0)).toBe('$0.00');
    expect(money(-1)).toBe('-$0.01');
  });
});
