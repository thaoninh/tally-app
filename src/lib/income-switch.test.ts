import { describe, expect, it, vi } from 'vitest';
import { BASIS } from './basis';
import { allSwitchPlan, expectedMonthlyLabel, isCounted, runAllSwitch, switchedLine, type SwitchSource } from './income-switch';

const today = '2026-12-17';
const mine: SwitchSource = { name: 'My paycheck', amountCents: 325000, frequency: 'biweekly', endDate: null, enabled: true, area: 'job' };
const second: SwitchSource = { name: 'Second paycheck', amountCents: 200000, frequency: 'semimonthly', endDate: null, enabled: true, area: 'job' };

describe('Turn all off / on', () => {
  it('asks to turn off what counts now, with the monthly amount that stops counting', () => {
    // 3,250 × 26 ÷ 12 = 7,041.67; 2,000 × 2 = 4,000.
    expect(allSwitchPlan([mine, second], today)).toEqual({
      turnOn: false,
      label: 'Turn all off',
      count: 2,
      monthlyCents: 1104167,
      title: 'Turn off all 2 income sources?',
      body: 'Cash flow and Upcoming will stop counting $11,041.67/mo. You can turn them back on any time.',
      confirmLabel: 'Turn off',
    });
  });

  it('names the one source that would change', () => {
    const plan = allSwitchPlan([mine, { ...second, enabled: false }], today)!;
    expect(plan).toMatchObject({ turnOn: false, count: 1, title: 'Turn off My paycheck?', monthlyCents: 704167 });
  });

  it('offers Turn all on when nothing counts, and leaves expired sources out', () => {
    const expired = { ...second, endDate: '2026-11-30' };
    const plan = allSwitchPlan([{ ...mine, enabled: false }, expired], today)!;
    expect(plan).toMatchObject({ turnOn: true, label: 'Turn all on', count: 1, monthlyCents: 704167, confirmLabel: 'Turn on' });
    // An expired source that's still on doesn't make the button say "Turn all off".
    expect(isCounted(expired, today)).toBe(false);
    expect(allSwitchPlan([expired], today)).toBeNull();
  });

  it('saves only after the person confirms', async () => {
    const plan = allSwitchPlan([mine, second], today)!;
    const save = vi.fn(async (enabled: boolean) => enabled);
    expect(await runAllSwitch(plan, async () => false, save)).toBe('cancelled');
    expect(save).not.toHaveBeenCalled();
    const confirm = vi.fn(async () => true);
    expect(await runAllSwitch(plan, confirm, save)).toBe(false);
    expect(save).toHaveBeenCalledWith(false);
    expect(confirm).toHaveBeenCalledWith({ title: plan.title, body: plan.body, confirmLabel: 'Turn off', danger: true });
  });
});

describe('the header caption', () => {
  it('says paychecks only when every counted source is job income', () => {
    expect(expectedMonthlyLabel([mine, second])).toBe(BASIS.expectedMonthlyPaychecks);
    expect(expectedMonthlyLabel([mine, { ...second, area: 'rental' }])).toBe('Expected from your income sources, per month');
    expect(expectedMonthlyLabel([])).toBe(BASIS.expectedMonthly);
  });
});

describe('switchedLine', () => {
  it('says who turned it on or off and when, first name only', () => {
    const at = new Date('2026-12-17T20:00:00Z');
    expect(switchedLine({ enabled: false, enabledChangedAt: at, enabledChangedByName: 'Pat Example' }, 'America/Los_Angeles')).toBe('Turned off by Pat on Dec 17');
    expect(switchedLine({ enabled: true, enabledChangedAt: at, enabledChangedByName: null }, 'America/Los_Angeles')).toBe('Turned on Dec 17');
    expect(switchedLine({ enabled: true, enabledChangedAt: null }, 'America/Los_Angeles')).toBeNull();
  });
});
