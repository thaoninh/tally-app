import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { TransactionRow } from '@/server/data';
import { TransactionList } from './TransactionList';

const longName = 'AMAZON MKTPL*ZX12AB34C AMZN.COM/BILL WA REALLY LONG MERCHANT NAME';

const row = {
  id: 2178,
  date: '2026-12-01',
  name: longName,
  merchant: null,
  amountCents: -4599,
  categoryId: null,
  accountName: 'Amazon Store Card',
  source: 'report',
  recurring: false,
  fixedCost: false,
  pending: false,
  excluded: false,
} as unknown as TransactionRow;

describe('TransactionList', () => {
  it('lets a long name wrap onto a second line instead of cutting it off (bug #25)', () => {
    const html = renderToStaticMarkup(
      createElement(TransactionList, { rows: [row], categories: [], highlight: new Set([2178]) }),
    );
    // The name's own span holds only the name, so badges can't squeeze it.
    expect(html).toMatch(new RegExp(`>${longName.replace(/[*.]/g, '\\$&')}</span>`));
    const nameSpan = html.match(/<span class="([^"]*)">AMAZON MKTPL/);
    expect(nameSpan).not.toBeNull();
    const classes = (nameSpan?.[1] ?? '').split(' ');
    expect(classes).toContain('line-clamp-2');
    expect(classes).toContain('break-words');
    expect(classes).not.toContain('truncate');
    expect(html).toContain('>New<');
    expect(html).toContain('>From report<');
  });

  it('offers a Select button for editing several at once only where asked (bug #19)', () => {
    const withSelect = renderToStaticMarkup(createElement(TransactionList, { rows: [row], categories: [], selectable: true }));
    expect(withSelect).toContain('Select</button>');
    const without = renderToStaticMarkup(createElement(TransactionList, { rows: [row], categories: [] }));
    expect(without).not.toContain('Select</button>');
  });
});
