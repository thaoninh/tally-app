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

  it('shows the account with its bank and last 4 on its own line, kept whole (QA 2026-12-18 C2)', () => {
    const card = { ...row, id: 1, accountName: '360 Performance Savings', accountInstitution: 'Capital One', accountMask: '1234' } as TransactionRow;
    const html = renderToStaticMarkup(createElement(TransactionList, { rows: [card], categories: [] }));
    const line = html.match(/<span class="[^"]*" data-testid="row-account">(.*?)<\/span><\/span>/)?.[1] ?? '';
    // Bank and last 4 come first and never shrink; only the name may be shortened.
    expect(line).toMatch(/^<span class="shrink-0 whitespace-nowrap">Capital One ••1234<\/span><span class="truncate">.*· 360 Performance Savings$/);
    // A name that already says the bank keeps the name first and the last 4 whole.
    const own = { ...card, accountName: 'Chase Checking', accountInstitution: 'Chase', accountMask: '0001' } as TransactionRow;
    const ownLine = renderToStaticMarkup(createElement(TransactionList, { rows: [own], categories: [] })).match(/data-testid="row-account">(.*?)<\/span><\/span>/)?.[1] ?? '';
    expect(ownLine).toMatch(/^<span class="truncate">Chase Checking<\/span><span class="shrink-0 whitespace-nowrap">.*••0001$/);
  });

  it('says each row’s day when the list is sorted by amount', () => {
    const html = renderToStaticMarkup(createElement(TransactionList, { rows: [row], categories: [], showDates: false, datesInRows: true }));
    expect(html).toMatch(/Dec 1(, 2026)? · /);
    expect(html).not.toContain('<h3');
  });
});
