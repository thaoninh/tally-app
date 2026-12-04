import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { cashFlowInsights, type CategoryShare } from '@/lib/cashflow-insights';
import type { CategoryRow } from '@/server/data';
import { CashFlowInsights } from './CashFlowInsights';

const period = { from: '2026-11-01', to: '2026-11-30', label: 'November 2026', key: '2026-11' };

/** Twelve categories, so eight are shown and four fall under "smaller categories". */
function setup() {
  const base = cashFlowInsights([]);
  const shares: CategoryShare[] = Array.from({ length: 12 }, (_, n) => ({
    categoryId: n + 1,
    cents: (12 - n) * 1000,
    ofSpending: null,
    ofIncome: null,
  }));
  const spending = shares.reduce((s, c) => s + c.cents, 0);
  const insights = { ...base, income: 200000, spending, categories: shares };
  const categories = new Map<number, CategoryRow>(
    shares.map((c) => [c.categoryId!, { id: c.categoryId, name: `Cat ${c.categoryId}`, emoji: '🧾', parentId: null } as unknown as CategoryRow]),
  );
  return renderToStaticMarkup(createElement(CashFlowInsights, { insights, categories, period }));
}

describe('CashFlowInsights', () => {
  it('lets the smaller categories be expanded to see and open each one (bug #32)', () => {
    const html = setup();
    const details = html.slice(html.indexOf('<details'));
    expect(details).toContain('<summary');
    expect(details).toMatch(/4 smaller categories/);
    // Each hidden category is listed inside, linking to its transactions.
    for (const id of [9, 10, 11, 12]) {
      expect(details).toContain(`Cat ${id}`);
      expect(details).toContain(`/transactions?category=${id}&amp;from=2026-11-01&amp;to=2026-11-30`);
    }
    // The top eight stay outside the collapsed part.
    expect(details).not.toContain('Cat 8<');
    expect(html.slice(0, html.indexOf('<details'))).toContain('Cat 8');
  });
});
