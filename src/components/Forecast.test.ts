// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PLAN, type ForecastPlan, type ForecastStart } from '@/lib/forecast';

// What the server keeps: Save writes here, and the page reads it back after `router.refresh()`.
const server = vi.hoisted(() => ({ plan: null as unknown, saves: [] as unknown[], refreshes: 0 }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => void server.refreshes++, push() {} }) }));
vi.mock('@/app/actions-forecast', () => ({
  saveForecast: async (plan: unknown) => {
    server.saves.push(plan);
    server.plan = plan;
    return { ok: true, data: { version: server.saves.length } };
  },
  undoForecastSave: async () => ({ ok: true, data: undefined }),
}));
// The chart measures the page, which a test page can't; it plays no part in saving.
vi.mock('recharts', () => {
  const Box = ({ children }: { children?: unknown }) => createElement('div', null, children as never);
  const Nothing = () => null;
  return { Area: Nothing, ComposedChart: Box, Line: Nothing, ReferenceLine: Nothing, ResponsiveContainer: Box, Tooltip: Nothing, XAxis: Nothing, YAxis: Nothing };
});

const { Forecast } = await import('./Forecast');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const start: ForecastStart = {
  month: '2027-01',
  cashCents: 2_000_000,
  investCents: 10_000_000,
  realEstateCents: 0,
  otherDebtCents: 0,
  mortgages: [],
  jobIncomeCents: 800_000,
  otherIncomeCents: 0,
  spendingCents: 600_000,
};
const averaged = { first: '2026-06', last: '2026-11', months: 6 };

let root: Root;
let host: HTMLElement;
const render = (saved: ForecastPlan) =>
  act(() => root.render(createElement(Forecast, { start, saved, averagedMonths: 6, averaged })));
const headerSaves = () => [...host.querySelectorAll<HTMLButtonElement>('[data-testid="forecast-header-save"]')];
const typeInto = async (label: string, value: string) => {
  const input = [...host.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))!.querySelector('input')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

beforeEach(() => {
  server.plan = null;
  server.saves = [];
  server.refreshes = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Forecast: the card header’s “N unsaved · Save” (QA 2026-12-18 F1)', () => {
  it('saves the plan and clears the unsaved count, like Save plan', async () => {
    const saved = { ...DEFAULT_PLAN };
    await render(saved);
    expect(headerSaves()).toHaveLength(0);
    expect(host.textContent).toContain('Saved');

    await typeInto('Retire at age', '62');
    expect(headerSaves()[0]!.textContent).toBe('1 unsaved · Save');
    expect(host.textContent).toContain('1 unsaved change');

    await act(async () => headerSaves()[0]!.click());
    // Saved on the server with the edit, and the page asked to reload it.
    expect(server.saves).toHaveLength(1);
    expect((server.plan as ForecastPlan).retireAge).toBe(62);
    expect(server.refreshes).toBe(1);

    // The page comes back with the saved plan: nothing reads as unsaved.
    await render(server.plan as ForecastPlan);
    expect(headerSaves()).toHaveLength(0);
    expect(host.textContent).not.toContain('unsaved');
    expect(host.textContent).toContain('Saved');
  });

  it('does not save a field in red: the header points to the bar that says what to fix', async () => {
    await render({ ...DEFAULT_PLAN });
    await typeInto('Retire at age', '62');
    await typeInto('Your age', 'abc');
    const scrolled = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrolled;
    await act(async () => headerSaves()[0]!.click());
    expect(server.saves).toHaveLength(0);
    expect(scrolled).toHaveBeenCalled();
    expect(host.textContent).toMatch(/Fix the field in red to save/);
  });
});

describe('Forecast Milestones on a phone (QA 2026-12-18 F3)', () => {
  it('has a Year column of a set width that matches where swipes come to rest, and equal columns after it', async () => {
    await render({ ...DEFAULT_PLAN, currentAge: 38, retireAge: 57 });
    const row = host.querySelector<HTMLElement>('[aria-label="Milestones by year"]') ?? host.querySelector<HTMLElement>('.scroll-fade')!;
    const table = row.querySelector('table')!;
    expect(table.className).toContain('table-fixed');
    const widths = [...table.querySelectorAll('col')].map((c) => c.style.width);
    expect(widths[0]).toBe('7rem');
    expect(row.className).toContain('scroll-pl-[7rem]');
    expect(new Set(widths.slice(1, 5))).toEqual(new Set(['5.5rem']));
    // "retire" sits under the year, so it can't widen the column.
    const retire = [...table.querySelectorAll('td')].find((td) => td.textContent?.includes('retire'))!;
    expect(retire.querySelector('.block')?.textContent).toBe('retire');
    expect(retire.className).toContain('overflow-hidden');
  });
});
