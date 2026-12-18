import { describe, expect, it } from 'vitest';
import type { FlowRow } from '@/server/data';
import { areaTiles, monthLines, subsetTiles, summarize } from './summary';
import { scheduledLabel, scheduledLines } from './scheduled';
import { TILES } from './tiles';
import type { ReportTxn } from './report';

const row = (kind: FlowRow['kind'], area: FlowRow['area'], cents: number): FlowRow => ({
  month: '2026-12',
  kind,
  area,
  categoryId: null,
  accountId: 1,
  recurring: false,
  fixedCost: false,
  cents,
});
const sum = (lines: { cents: number }[]) => lines.reduce((s, l) => s + l.cents, 0);

describe("Home's month lines (QA 2026-12-18 B5)", () => {
  it('add up to Left over to the cent, with personal spending, card benefits and other income', () => {
    const s = summarize([
      row('income', 'job', 850000),
      row('income', 'rental', 435000),
      row('expense', 'rental', 637001),
      row('income', 'card_benefit', 2500),
      row('expense', 'business', 14109),
      row('income', 'business', 1999),
      row('income', 'personal', 32000),
      row('expense', 'personal', 453689),
    ]);
    const lines = monthLines(s);
    expect(sum(lines)).toBe(s.net);
    expect(lines.map((l) => [l.label, l.cents])).toEqual([
      ['Job income', 850000],
      ['Business investment, net', -202001],
      ['Business income', 1999],
      ['Card benefits', 2500],
      ['Other income', 32000],
      ['Business expenses', -14109],
      ['Personal spending', -453689],
    ]);
    // Each line opens the drill-down for exactly that number.
    for (const l of lines) expect(TILES[l.tile]).toBeDefined();
  });

  it('leaves out lines with nothing and still adds up (refunds above spending included)', () => {
    const s = summarize([row('income', 'job', 100001), row('expense', 'personal', -500)]);
    const lines = monthLines(s);
    expect(lines.map((l) => l.label)).toEqual(['Job income', 'Personal spending']);
    expect(sum(lines)).toBe(s.net);
    expect(monthLines(summarize([]))).toEqual([]);
  });
});

describe("Cash flow's area tiles", () => {
  // The staging-shaped month QA saw: $320 of Other income had no tile, so the tiles came up short.
  const s = summarize([
    row('income', 'job', 850000),
    row('income', 'rental', 435000),
    row('expense', 'rental', 637001),
    row('income', 'card_benefit', 2500),
    row('expense', 'business', 14109),
    row('income', 'business', 1999),
    row('income', 'personal', 32000),
    row('expense', 'personal', 453689),
  ]);
  const signed = (t: ReturnType<typeof areaTiles>[number]) => (t.flow === 'out' ? -t.shownCents : t.shownCents);

  it('include Other income and Business income, so the tiles add up to Left over to the cent', () => {
    const tiles = areaTiles(s);
    expect(tiles.map((t) => t.tile)).toEqual(['job', 'rental', 'business-income', 'benefits', 'other-income', 'business', 'personal']);
    expect(tiles.reduce((sum, t) => sum + signed(t), 0)).toBe(s.net);
  });

  it('show money in and out as positive amounts, the property net with its sign, each named as its drill-down', () => {
    const byTile = new Map(areaTiles(s).map((t) => [t.tile, t]));
    expect(byTile.get('other-income')).toMatchObject({ flow: 'in', shownCents: 32000, label: 'Other income' });
    expect(byTile.get('business')).toMatchObject({ flow: 'out', shownCents: 14109, label: 'Business expenses' });
    expect(byTile.get('personal')).toMatchObject({ flow: 'out', shownCents: 453689 });
    expect(byTile.get('rental')).toMatchObject({ flow: 'net', shownCents: -202001 });
    for (const t of areaTiles(s)) expect(t.label).toBe(TILES[t.tile].title);
  });

  it('match Home: the same lines, in the same order', () => {
    expect(areaTiles(s).map((t) => [t.tile, t.cents])).toEqual(monthLines(s).map((l) => [l.tile, l.cents]));
  });

  it('a refund bigger than spending makes that tile money in, and it still adds up', () => {
    const r = summarize([row('income', 'job', 100001), row('expense', 'personal', -500)]);
    const tiles = areaTiles(r);
    expect(tiles.find((t) => t.tile === 'personal')).toMatchObject({ flow: 'in', shownCents: 500 });
    expect(tiles.reduce((sum, t) => sum + signed(t), 0)).toBe(r.net);
  });
});

describe('scheduled entries', () => {
  const txn = (over: Partial<ReportTxn>): ReportTxn => ({
    id: 1,
    date: '2026-12-31',
    kind: 'income',
    area: 'job',
    categoryId: null,
    accountId: 1,
    merchant: 'Bonus',
    description: 'Bonus',
    recurring: false,
    fixedCost: false,
    source: 'manual',
    cents: 250000,
    ...over,
  });
  it('say "Scheduled, Dec 31", earliest first, signed, and filter to a Cash flow number', () => {
    expect(scheduledLabel('2026-12-31')).toBe('Scheduled, Dec 31');
    const rows = [txn({}), txn({ id: 2, date: '2026-12-20', kind: 'expense', area: 'personal', merchant: 'Rent', cents: 200000, fixedCost: true })];
    expect(scheduledLines(rows).map((l) => [l.label, l.name, l.cents])).toEqual([
      ['Scheduled, Dec 20', 'Rent', -200000],
      ['Scheduled, Dec 31', 'Bonus', 250000],
    ]);
    expect(scheduledLines(rows, TILES.job).map((l) => l.name)).toEqual(['Bonus']);
    expect(scheduledLines(rows, TILES.personal).map((l) => l.name)).toEqual(['Rent']);
    expect(scheduledLines(rows, TILES.fixed).map((l) => l.name)).toEqual(['Rent']);
    expect(scheduledLines(rows, TILES['other-income'])).toEqual([]);
  });
});

describe("Cash flow's Of which tiles (polish 2026-12-18 A2)", () => {
  const flagged = (cents: number, flags: Partial<Pick<FlowRow, 'fixedCost' | 'recurring'>>, area: FlowRow['area'] = 'personal'): FlowRow => ({
    ...row('expense', area, cents),
    fixedCost: false,
    recurring: false,
    ...flags,
  });
  // December's shape: fixed costs are most of the spending, so adding them to the tiles double-counts.
  const s = summarize([
    row('income', 'personal', 220000),
    flagged(736863, { fixedCost: true }),
    flagged(120000, { fixedCost: true, recurring: true }, 'rental'),
    flagged(115806, {}),
  ]);

  it('are never among the tiles that add up to Left over', () => {
    const additive = areaTiles(s);
    const subset = subsetTiles(s);
    expect(subset.map((t) => t.tile)).toEqual(['fixed', 'recurring']);
    const additiveKeys = new Set(additive.map((t) => t.tile));
    for (const t of subset) expect(additiveKeys.has(t.tile)).toBe(false);
    // The area tiles alone add up to Left over; with the subset tiles they wouldn't.
    expect(sum(additive)).toBe(s.net);
    expect(sum([...additive, ...subset])).not.toBe(s.net);
  });

  it('are signed as money out and are parts of the spending, not more of it', () => {
    const [fixed, recurring] = subsetTiles(s);
    expect(fixed).toMatchObject({ label: 'Fixed costs', cents: -856863, alsoRecurring: false });
    expect(recurring).toMatchObject({ label: 'Recurring expenses', cents: -120000 });
    for (const t of subsetTiles(s)) expect(-t.cents).toBeLessThanOrEqual(s.spending);
  });

  it('show recurring only once when it is exactly the fixed costs, and nothing when there are none', () => {
    const same = summarize([flagged(5000, { fixedCost: true, recurring: true })]);
    expect(subsetTiles(same)).toEqual([expect.objectContaining({ tile: 'fixed', cents: -5000, alsoRecurring: true })]);
    expect(subsetTiles(summarize([row('expense', 'personal', 100)]))).toEqual([]);
  });
});
