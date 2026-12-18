import { describe, expect, it } from 'vitest';
import type { Area } from '@/db/schema';
import { sankeyData, type Lookup, type ReportTxn } from './report';
import { fitAmount, layoutSankey, pct, sankeyNodeText, sankeyOutline, textWidth, wrapName, type Box, type SankeyLayout } from './sankey-layout';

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
    if (box.x < 0 || box.y < 0 || box.x + box.w > layout.width + 0.5 || box.y + box.h > layout.height + 0.5) found.push(`"${a.fullName}" runs off the chart`);
    for (const b of nodes.slice(i + 1)) if (overlaps(box, b.label)) found.push(`"${a.fullName}" overlaps "${b.fullName}"`);
    for (const [j, bar] of bars.entries()) if (overlaps(box, bar)) found.push(`"${a.fullName}" crosses the bar of "${nodes[j]!.fullName}"`);
    // The box must really hold the text drawn in it.
    expect(box.w + 0.01).toBeGreaterThanOrEqual(Math.max(...a.nameLines.map((l) => textWidth(l, layout.font)), textWidth(a.amount, layout.font, true)));
    expect(a.nameYs[0]! - layout.font).toBeGreaterThanOrEqual(box.y - 0.01);
    expect(a.amountY + layout.font * 0.3).toBeLessThanOrEqual(box.y + box.h + 0.01);
    // An amount is never cut short (QA 2026-12-18: "$9,7…").
    if (a.amount.includes('…')) found.push(`"${a.fullName}" has its amount cut: ${a.amount}`);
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

  it('wraps names too long for their gap onto more lines and keeps the amount', () => {
    const data = sankeyData(crowded, look, false);
    const narrow = layoutSankey(data, 343).nodes.find((n) => n.fullName.startsWith('🔧'))!;
    expect(narrow.nameLines.length).toBeGreaterThan(1);
    // Nothing is cut: the lines put back together are the whole name.
    expect(narrow.nameLines.join(' ')).toBe('🔧 Property repairs and maintenance');
    expect(narrow.fullName).toBe('🔧 Property repairs and maintenance');
    for (let k = 1; k < narrow.nameYs.length; k++) expect(narrow.nameYs[k]).toBeGreaterThan(narrow.nameYs[k - 1]!);
    expect(narrow.amountY).toBeGreaterThan(narrow.nameYs.at(-1)!);
    expect(narrow.amount).toMatch(/^\$/);
    const wide = layoutSankey(data, 1200).nodes.find((n) => n.fullName.startsWith('🔧'))!;
    expect(wide.nameLines).toEqual(['🔧 Property repairs and maintenance']);
    expect(wide.amount).toBe(`$600.00 (${pct(60_000, data.basis)})`);
  });

  it('keeps long names and amounts whole on a 390px phone (QA 2026-12-18: "Mortgage &…", "$9,7…")', () => {
    const rows = [
      txn({ kind: 'income', area: 'job', categoryId: 1, cents: 220_000 }),
      spend(10, 528_264, 'personal', true),
      spend(10, 178_180),
      spend(11, 975_412),
      spend(16, 9_000),
    ];
    for (const width of [358, 343]) {
      const layout = layoutSankey(sankeyData(rows, look, true), width);
      expect(problems(layout)).toEqual([]);
      for (const n of layout.nodes) {
        expect(n.nameLines.join(' ')).toBe(n.fullName);
        expect(n.amount).not.toContain('…');
      }
      const mortgage = layout.nodes.find((n) => n.fullName.includes('Mortgage & rent (fixed part)'))!;
      expect(mortgage.nameLines.length).toBeGreaterThan(1);
    }
  });

  it('never cuts an amount: it drops the share, then abbreviates', () => {
    expect(fitAmount(975_412, '44.3%', 10, 200)).toBe('$9,754.12 (44.3%)');
    expect(fitAmount(975_412, '44.3%', 10, 60)).toBe('$9,754.12');
    expect(fitAmount(975_412, '44.3%', 10, 40)).toBe('$9.8K');
    expect(fitAmount(975_412, '44.3%', 10, 5)).toBe('$9.8K');
    expect(wrapName('🏠 Mortgage & rent (fixed part)', 10, 80)).toEqual(['🏠 Mortgage &', 'rent (fixed', 'part)']);
  });
});

describe('sankeyOutline', () => {
  it('lists every bar once, with the same name, amount and share as the chart', () => {
    const data = sankeyData(crowded, look, true);
    const outline = sankeyOutline(data)!;
    const rows = [...outline.into, outline.middle, ...outline.out.flatMap((g) => [g, ...g.children])];
    // Every node, exactly once.
    expect(rows.map((r) => r.index).sort((a, b) => a - b)).toEqual(data.nodes.map((_, i) => i));
    for (const r of rows) {
      const n = data.nodes[r.index]!;
      expect(r.cents).toBe(n.cents);
      // The tap readout says the same name, amount and share.
      expect(sankeyNodeText(data, r.index)).toBe(`${r.name}: ${r.amount} (${r.share} of ${data.basisLabel.toLowerCase()})`);
    }
    // In adds up to the middle bar, and so does out; each group's categories add up to the group.
    const sum = (xs: { cents: number }[]) => xs.reduce((s, x) => s + x.cents, 0);
    expect(sum(outline.into)).toBe(outline.middle.cents);
    expect(sum(outline.out)).toBe(outline.middle.cents);
    for (const g of outline.out) if (g.children.length) expect(sum(g.children)).toBe(g.cents);
    expect(outline.middle.name).toBe(data.basisLabel);
    // Full names, never cut.
    expect(rows.some((r) => r.name.includes('Property repairs and maintenance'))).toBe(true);
    expect(rows.every((r) => !r.name.includes('…'))).toBe(true);
  });

  it('is empty without a middle bar', () => {
    expect(sankeyOutline({ ...sankeyData(crowded, look, false), nodes: [], links: [] })).toBeNull();
  });
});
