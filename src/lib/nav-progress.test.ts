import { describe, expect, it } from 'vitest';
import { opensAppPage } from './nav-progress';

const here = 'https://tally.example/reports?tab=spending';

describe('opensAppPage', () => {
  it('starts for another page or the same page with other search params', () => {
    expect(opensAppPage({ href: '/cash-flow' }, here)).toBe(true);
    expect(opensAppPage({ href: '/reports?tab=income' }, here)).toBe(true);
    expect(opensAppPage({ href: 'https://tally.example/reports' }, here)).toBe(true);
  });

  it('does not start for the page already shown or a #hash on it', () => {
    expect(opensAppPage({ href: '/reports?tab=spending' }, here)).toBe(false);
    expect(opensAppPage({ href: '#milestones' }, here)).toBe(false);
  });

  it('does not start for new tabs, downloads or other sites', () => {
    expect(opensAppPage({ href: '/cash-flow', target: '_blank' }, here)).toBe(false);
    expect(opensAppPage({ href: '/api/export/transactions.csv', download: true }, here)).toBe(false);
    expect(opensAppPage({ href: 'https://github.com/x/y' }, here)).toBe(false);
    expect(opensAppPage({ href: 'mailto:someone@example.com' }, here)).toBe(false);
    expect(opensAppPage({ href: '/cash-flow' }, here, { button: 0, metaKey: true })).toBe(false);
    expect(opensAppPage({ href: '/cash-flow' }, here, { button: 1 })).toBe(false);
  });
});
