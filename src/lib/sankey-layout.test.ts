import { describe, expect, it } from 'vitest';
import type { Area } from '@/db/schema';
import { sankeyData, type Lookup, type ReportTxn } from './report';
import { layoutSankey, pct, textWidth, type Box, type SankeyLayout } from './sankey-layout';

// Bug #4: labels on the Reports Sankey ran into each other — middle-column labels faced "Total income"
// across the same gap, and thin neighbouring bars in the right column stacked their labels.

const names: Record<number, { name: string; emoji: string }> = {
  1: { name: 'Paycheck', emoji: '💼' },
  2: { name: 'Rent received', emoji: '🏘️' },
  3: { name: 'Card cash back', emoji: '💳' },
  10: { name: 'Mortgage & rent', emoji: '🏠' },
  11: { name: 'Groceries', emoji: '🛒' },
  12: { name: 'Insurance', emoji: '🛡️' },
  13: { name: 'Phone & internet', emoji: '📱' },
  14: { name: 'Restaurants', emoji: '🍽️' },
  15: { name: 'Shopping', emoji: '🛍️' },
  16: { name: 'Subscriptions and memberships', emoji: '📺' },
  17: { name: 'Gas', emoji: '⛽' },
  18: { name: 'Property repairs and maintenance', emoji: '🔧' },
  19: { name: 'Utilities', emoji: '💡' },
  20: { name: 'Office supplies', emoji: '📎' },
};
const look: Lookup = { category: (id) => names[id], account: () => 'Checking' };
let id = 0;
const txn = (p: Partial<ReportTxn>): ReportTxn => ({
  id: (id += 1),
  date: '2026-11-01',
  kind: 'expense',
  area: 'personal',
  categoryId: null,
  accountId: 1,
  merchant: 'Store',
  description: 'STORE',
  cents: 100,
  recurring: false,
  fixedCost: false,
  source: 'plaid',
  ...p,
});
const spend = (categoryId: number, cents: number, area: Area = 'personal', fixedCost = false) => txn({ categoryId, cents, area, fixedCost });

/** A real-looking month: big income and mortgage, plus many small categories in several areas. */
const crowded = [
  txn({ kind: 'income', area: 'job', categoryId: 1, cents: 1_200_000 }),
  txn({ kind: 'income', area: 'rental', categoryId: 2, cents: 450_000 }),
  txn({ kind: 'income', area: 'card_benefit', categoryId: 3, cents: 2_500 }),
  spend(10, 520_000, 'personal', true),
  spend(12, 9_000, 'personal', true),
  spend(13, 8_500, 'personal', true),
  spend(19, 7_000, 'personal', true),
  spend(11, 90_000),
  spend(14, 41_000),
  spend(15, 30_000),
  spend(16, 4_000),
  spend(17, 3_500),
  spend(13, 1_200),
  spend(12, 900),
  spend(18, 60_000, 'rental'),
  spend(19, 2_000, 'rental'),
  spend(12, 1_500, 'rental'),
  spend(20, 1_100, 'business'),
  spend(13, 900, 'business'),
];
const overspent = [txn({ kind: 'income', area: 'job', categoryId: 1, cents: 300_000 }), ...crowded.filter((r) => r.kind === 'expense')];
const lean = [txn({ kind: 'income', area: 'job', categoryId: 1, cents: 500_000 }), spend(11, 25_000), spend(10, 200_000, 'personal', true)];
const incomeOnly = [txn({ kind: 'income', area: 'job', categoryId: 1, cents: 500_000 })];

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function problems(layout: SankeyLayout) {
  const found: string[] = [];
  const { nodes } = layout;
  const bars = nodes.map((n) => ({ x: n.x, y: n.y, w: n.w, h: Math.max(n.h, 1) }));
  for (const [i, a] of nodes.entries()) {
    const box = a.label;
    if (box.x < 0 || box.y < 0 || box.x + box.w > layout.width + 0.5 || box.y + box.h > layout.height + 0.5) found.push(`"${a.name}" runs off the chart`);
    for (const b of nodes.slice(i + 1)) if (overlaps(box, b.label)) found.push(`"${a.name}" overlaps "${b.name}"`);
    for (const [j, bar] of bars.entries()) if (overlaps(box, bar)) found.push(`"${a.name}" crosses the bar of "${nodes[j]!.name}"`);
    // The box must really hold the text drawn in it.
    expect(box.w + 0.01).toBeGreaterThanOrEqual(Math.max(textWidth(a.name, layout.font), textWidth(a.amount, layout.font, true)));
    expect(a.line1Y - layout.font).toBeGreaterThanOrEqual(box.y - 0.01);
    expect(a.line2Y + layout.font * 0.3).toBeLessThanOrEqual(box.y + box.h + 0.01);
  }
  return found;
}

describe('Sankey layout', () => {
  const cases = { crowded, overspent, lean, incomeOnly };
  const widths = { 'a 375px phone (343px chart)': 343, 'a small phone': 300, 'a tablet': 600, 'a laptop': 860, 'a wide screen': 1200 };
  for (const [caseName, rows] of Object.entries(cases))
    for (const showAll of [false, true])
      for (const [widthName, width] of Object.entries(widths))
        it(`keeps every label clear on ${widthName} — ${caseName}${showAll ? ', all categories' : ''}`, () => {
          const layout = layoutSankey(sankeyData(rows, look, showAll), width);
          expect(problems(layout)).toEqual([]);
        });

  it('puts each gap between columns in the hands of one column only', () => {
    const data = sankeyData(crowded, look, false);
    const layout = layoutSankey(data, 860);
    const side = (name: string) => layout.nodes[data.nodes.findIndex((n) => n.name === name)]!.side;
    expect(side('Paycheck')).toBe('right');
    expect(side('Total income')).toBe('top');
    expect(side('Personal spending')).toBe('left');
    expect(side('Groceries')).toBe('left');
  });

  it('grows taller with more nodes instead of squashing the bars', () => {
    const few = layoutSankey(sankeyData(lean, look, false), 860);
    const many = layoutSankey(sankeyData(crowded, look, true), 860);
    expect(many.height).toBeGreaterThan(few.height);
    // The biggest bars keep their size whatever the node count.
    const total = (l: SankeyLayout) => l.nodes.find((n) => n.side === 'top')!.h;
    expect(total(many)).toBeCloseTo(total(few));
  });

  it('keeps bars and links in proportion to the money', () => {
    const data = sankeyData(crowded, look, false);
    const layout = layoutSankey(data, 860);
    const perCent = layout.nodes[0]!.h / data.nodes[0]!.cents;
    for (const [i, n] of layout.nodes.entries()) expect(n.h).toBeCloseTo(data.nodes[i]!.cents * perCent);
    for (const [i, l] of layout.links.entries()) expect(l.width).toBeCloseTo(data.links[i]!.value * perCent);
    // Links leaving a bar stack inside it without spilling past its bottom.
    const out = new Map<number, number>();
    for (const l of layout.links) out.set(l.source, (out.get(l.source) ?? 0) + l.width);
    for (const [src, w] of out) expect(w).toBeLessThanOrEqual(layout.nodes[src]!.h + 0.01);
  });

  it('shortens names too long for their gap and keeps the amount', () => {
    const data = sankeyData(crowded, look, false);
    const narrow = layoutSankey(data, 343).nodes.find((n) => n.name.startsWith('🔧'))!;
    expect(narrow.name.endsWith('…')).toBe(true);
    expect(narrow.amount).toMatch(/^\$/);
    const wide = layoutSankey(data, 1200).nodes.find((n) => n.name.startsWith('🔧'))!;
    expect(wide.name).toBe('🔧 Property repairs and maintenance');
    expect(wide.amount).toBe(`$600.00 (${pct(60_000, data.basis)})`);
  });
});
