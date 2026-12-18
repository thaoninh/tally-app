import type { Area, IncomeFrequency } from '@/db/schema';
import { BASIS } from './basis';
import { money } from './format';
import { monthlyTotal } from './income';

/** What the Income page needs of a source to decide what's counted and what "Turn all" does. */
export type SwitchSource = {
  name: string;
  amountCents: number;
  frequency: IncomeFrequency;
  endDate: string | null;
  enabled: boolean;
  area?: Area;
};

export const isExpired = (s: { endDate: string | null }, today: string) => Boolean(s.endDate && s.endDate < today);

/** Counted in Cash flow and Upcoming: on and not expired. The one rule for the header, its count and the "Turn all" button. */
export const isCounted = (s: { enabled: boolean; endDate: string | null }, today: string) => s.enabled && !isExpired(s, today);

/**
 * The header's caption: "paychecks" only while every counted source is job income, so rent or
 * other income entered here isn't called a paycheck (QA 2026-12-18).
 */
export function expectedMonthlyLabel(counted: { area?: Area }[]): string {
  return counted.length > 0 && counted.every((s) => s.area === 'job') ? BASIS.expectedMonthlyPaychecks : BASIS.expectedMonthly;
}

export type AllSwitchPlan = {
  /** True: the button turns sources on. */
  turnOn: boolean;
  label: string;
  /** Sources whose counting changes. */
  count: number;
  /** The monthly income that starts or stops counting. */
  monthlyCents: number;
  title: string;
  body: string;
  confirmLabel: string;
};

const plural = (n: number) => `${n} income source${n === 1 ? '' : 's'}`;

/**
 * What "Turn all off / on" would do, worded for its confirmation. Expired sources count either way,
 * so they are left out: the button reads "Turn all off" exactly while the header counts something.
 * Null when every source has expired (the button then has nothing to do).
 */
export function allSwitchPlan(sources: SwitchSource[], today: string): AllSwitchPlan | null {
  const live = sources.filter((s) => !isExpired(s, today));
  if (live.length === 0) return null;
  const turnOn = !live.some((s) => s.enabled);
  const changing = live.filter((s) => s.enabled !== turnOn);
  const monthlyCents = monthlyTotal(changing);
  const n = changing.length;
  const which = n === 1 ? changing[0]!.name : n === live.length ? `all ${plural(n)}` : plural(n);
  return turnOn
    ? {
        turnOn,
        label: 'Turn all on',
        count: n,
        monthlyCents,
        title: `Turn on ${which}?`,
        body: `Cash flow and Upcoming will start counting ${money(monthlyCents)}/mo from ${n === 1 ? 'it' : 'them'} again.`,
        confirmLabel: 'Turn on',
      }
    : {
        turnOn,
        label: 'Turn all off',
        count: n,
        monthlyCents,
        title: `Turn off ${which}?`,
        body: `Cash flow and Upcoming will stop counting ${money(monthlyCents)}/mo. You can turn ${n === 1 ? 'it' : 'them'} back on any time.`,
        confirmLabel: 'Turn off',
      };
}

export type ConfirmAsk = (options: { title: string; body: string; confirmLabel: string; danger?: boolean }) => Promise<boolean>;

/**
 * The "Turn all" button's click: ask first, and save only once the person says yes. A single tap
 * used to switch every paycheck off at once with no question (QA 2026-12-18).
 */
export async function runAllSwitch<T>(plan: AllSwitchPlan, confirm: ConfirmAsk, save: (enabled: boolean) => Promise<T>): Promise<T | 'cancelled'> {
  const ok = await confirm({ title: plan.title, body: plan.body, confirmLabel: plan.confirmLabel, danger: !plan.turnOn });
  if (!ok) return 'cancelled';
  return save(plan.turnOn);
}

/**
 * "Turned off by Sam on Dec 17": who last flipped the switch and when, first name only, in the
 * household's time zone. Null when Tally hasn't recorded it (sources switched before it did).
 */
export function switchedLine(
  s: { enabled: boolean; enabledChangedAt: Date | string | null; enabledChangedByName?: string | null },
  timeZone?: string,
): string | null {
  if (!s.enabledChangedAt) return null;
  const when = new Date(s.enabledChangedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(timeZone && { timeZone }) });
  const first = s.enabledChangedByName?.trim().split(/\s+/)[0];
  return `Turned ${s.enabled ? 'on' : 'off'}${first ? ` by ${first} on` : s.enabled ? '' : ' on'} ${when}`;
}
