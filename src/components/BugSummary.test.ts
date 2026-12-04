import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { BugStatus } from '@/db/schema';
import { BugRow, BugStatusBadge } from './BugSummary';

const row = (status: BugStatus, defaultOpen?: boolean) =>
  renderToStaticMarkup(
    createElement(BugRow, { id: 10, status, description: 'Bugs should collapse\nsecond line', meta: 'Sam · Nov 19', defaultOpen, children: createElement('p', null, 'full body') }),
  );

describe('BugRow', () => {
  it('is a collapsible row, closed by default', () => {
    const html = row('new');
    expect(html).toMatch(/^<details(?![^>]*\bopen\b)/);
    expect(html).toContain('<summary');
    expect(html).toContain('>#10<');
    expect(html).toContain('Bugs should collapse');
    expect(html).not.toContain('second line');
    expect(html).toContain('Sam · Nov 19');
    // The full report is inside the details, below the summary.
    expect(html.indexOf('full body')).toBeGreaterThan(html.indexOf('</summary>'));
  });

  it('can start open', () => {
    expect(row('new', true)).toMatch(/^<details[^>]*\bopen=""/);
  });

  it.each([
    ['new', 'var(--neg)', 'New'],
    ['wip', 'var(--yellow)', 'WIP'],
    ['fixed', 'var(--pos)', 'Fixed'],
  ] as const)('tints a %s report and its badge', (status, color, label) => {
    const html = row(status);
    expect(html).toContain(`border-left-color:${color}`);
    expect(html).toContain(`data-status="${status}"`);
    expect(html).toMatch(new RegExp(`data-status="${status}"[^>]*style="color:${color.replace(/[()]/g, '\\$&')}[^"]*">${label}<`));
  });
});

describe('BugStatusBadge', () => {
  it('shows the label in the status color', () => {
    expect(renderToStaticMarkup(createElement(BugStatusBadge, { status: 'wip' }))).toContain('>WIP<');
  });
});
