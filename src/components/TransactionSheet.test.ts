import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TransactionRow } from '@/server/data';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {} }) }));

const { TransactionSheet } = await import('./TransactionSheet');

const transaction = {
  id: 2178,
  date: '2026-11-30',
  name: 'IRONHORSEPOWERSERVICE',
  merchant: 'IronHorse Power Services',
  amountCents: -13187,
  categoryId: null,
  accountName: 'CREDIT CARD',
  accountMask: '2967',
  source: 'plaid',
  recurring: true,
  fixedCost: true,
  pending: true,
  excluded: false,
} as unknown as TransactionRow;

describe('TransactionSheet', () => {
  it('shows the whole name in the header instead of cutting it off (bug #25)', () => {
    const html = renderToStaticMarkup(createElement(TransactionSheet, { transaction, categories: [], onClose() {} }));
    const name = html.match(/<p class="([^"]*)">IronHorse Power Services<\/p>/);
    expect(name).not.toBeNull();
    expect(name?.[1]).not.toContain('truncate');
    expect(name?.[1]).toContain('break-words');
    const raw = html.match(/<p class="([^"]*)">IRONHORSEPOWERSERVICE<\/p>/);
    expect(raw?.[1]).not.toContain('truncate');
  });

  it('shows who added a hand-entered row and when, with Edit and Delete (bug #22)', () => {
    const manual = { ...transaction, source: 'manual', addedBy: 'Alex Salian', createdAt: new Date('2026-12-03T09:00:00Z'), amountCents: 800540, pending: false } as unknown as TransactionRow;
    const html = renderToStaticMarkup(createElement(TransactionSheet, { transaction: manual, categories: [], onClose() {} }));
    expect(html).toContain('Added by Alex on Dec 3, 2026');
    expect(html).toContain('Edit');
    expect(html).toContain('Delete');
    const bank = renderToStaticMarkup(createElement(TransactionSheet, { transaction, categories: [], onClose() {} }));
    expect(bank).not.toContain('Added by');
    expect(bank).not.toContain('>Edit<');
  });

  it('keeps padding under the footer buttons, and fills Edit and Delete so they stand out', () => {
    const manual = { ...transaction, source: 'manual', addedBy: null, createdAt: new Date('2026-12-03T09:00:00Z') } as unknown as TransactionRow;
    const html = renderToStaticMarkup(createElement(TransactionSheet, { transaction: manual, categories: [], onClose() {} }));
    expect(html).toMatch(/class="pb-safe-pad [^"]*p-4/);
    expect(html).not.toMatch(/class="pb-safe /);
    const edit = html.match(/<button[^>]*class="([^"]*)"[^>]*>(?:(?!<\/button>).)*Edit<\/button>/)?.[1];
    expect(edit).toContain('bg-accent');
    const del = html.match(/<button[^>]*class="([^"]*)"[^>]*>Delete<\/button>/)?.[1];
    expect(del).toContain('bg-neg/10');
  });

  it('says changes save automatically and applies to this transaction only by default (QA 2026-12-17 #17)', () => {
    const html = renderToStaticMarkup(createElement(TransactionSheet, { transaction, categories: [], onClose() {} }));
    expect(html).toContain('Changes save automatically.');
    const radios = [...html.matchAll(/<button[^>]*role="radio"[^>]*aria-checked="(true|false)"[^>]*>(.*?)<\/button>/g)].map((m) => [m[1], m[2]]);
    expect(radios).toHaveLength(2);
    expect(radios[0]![0]).toBe('true');
    expect(radios[0]![1]).toContain('This transaction');
    expect(radios[1]![0]).toBe('false');
    expect(radios[1]![1]).toContain('All from “IronHorse Power Services”');
    expect(radios[1]![1]).toContain('creates a rule');
    // No "always use this" box ticked ahead of the category chips, and no second "apply to all" box.
    expect(html).not.toContain('Always use this');
    expect(html).not.toContain('Apply to all');
    expect(html).not.toMatch(/type="checkbox"[^>]*checked=""[^>]*class="size-4/);
  });
});

describe('TransactionSheet status line (polish 2026-12-18)', () => {
  it('keeps one fixed height, so a "Saved" note never cuts off the categories above it', () => {
    const html = renderToStaticMarkup(createElement(TransactionSheet, { transaction, categories: [], onClose() {} }));
    const status = html.match(/<p class="([^"]*)"[^>]*data-testid="sheet-status"/);
    expect(status).not.toBeNull();
    const classes = status![1]!.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['h-12', 'shrink-0', 'line-clamp-2']));
    expect(classes.some((c) => c.startsWith('min-h-'))).toBe(false);
  });
});
