import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CategoryRow } from '@/server/data';
import { CategoryPicker } from './CategoryPicker';

const cat = (id: number, name: string, kind: string, area: string, parentId: number | null = null) =>
  ({ id, name, kind, area, parentId, emoji: '•', sortOrder: id }) as unknown as CategoryRow;

const categories = [
  cat(1, 'Paycheck', 'income', 'job'),
  cat(2, 'Groceries', 'expense', 'personal'),
  cat(3, 'Transfer', 'transfer', 'personal'),
  cat(4, 'Maple St', 'group', 'rental'),
  cat(5, 'Rent', 'income', 'rental', 4),
  cat(6, 'Oak Ave', 'group', 'rental'),
  cat(7, 'Rent', 'income', 'rental', 6),
  cat(8, 'Repairs', 'expense', 'rental', 6),
];

const render = (props: Partial<Parameters<typeof CategoryPicker>[0]>) =>
  renderToStaticMarkup(createElement(CategoryPicker, { categories, selectedId: null, amountCents: 1000, onPick() {}, ...props }));

describe('CategoryPicker (QA 2026-12-17 #25)', () => {
  it('shows income and transfers for money in, with spending one tap away', () => {
    const html = render({ amountCents: 1000 });
    expect(html).toContain('Paycheck');
    expect(html).toContain('Transfer');
    expect(html).not.toContain('Groceries');
    expect(html).not.toContain('Repairs');
    expect(html).toContain('Show spending categories too (for a refund)');
  });

  it('shows spending for money out', () => {
    const html = render({ amountCents: -1000 });
    expect(html).toContain('Groceries');
    expect(html).toContain('Repairs');
    expect(html).not.toContain('Paycheck');
    expect(html).toContain('Show income categories too');
  });

  it('shows everything for a mix of money in and out', () => {
    const html = render({ mixed: true });
    expect(html).toContain('Groceries');
    expect(html).toContain('Paycheck');
    expect(html).not.toContain('Show ');
  });

  it('names each property’s Rent apart', () => {
    const html = render({ amountCents: 1000 });
    expect(html).toContain('Rent · Maple St');
    expect(html).toContain('Rent · Oak Ave');
  });

  it('lists the suggested category first, highlighted', () => {
    const html = render({ amountCents: -1000, suggestedId: 2 });
    expect(html).toMatch(/data-testid="suggested".*Suggested.*Groceries/);
    expect(html.indexOf('Suggested')).toBeLessThan(html.indexOf('Personal spending'));
    expect(html).toMatch(/ring-2[^"]*"[^>]*>.*?Groceries/);
  });
});
