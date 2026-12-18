import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {} }) }));
vi.mock('@/app/actions', () => ({ addWatchSymbol: async () => ({ ok: true, data: 'AAPL' }), removeWatchSymbol: async () => ({ ok: true, data: undefined }) }));

const { WatchButton } = await import('./WatchButton');

describe('WatchButton on a holding page (polish 2026-12-18)', () => {
  it('offers to add a ticker that is not watched, as a 44px button', () => {
    const html = renderToStaticMarkup(createElement(WatchButton, { symbol: 'AAPL', watching: false }));
    expect(html).toContain('Add to watchlist');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toMatch(/class="[^"]*min-h-11/);
  });

  it('offers to remove one already watched', () => {
    const html = renderToStaticMarkup(createElement(WatchButton, { symbol: 'AAPL', watching: true }));
    expect(html).toContain('Remove from watchlist');
    expect(html).toContain('aria-pressed="true"');
  });

  it('is shown only while Investment watch is on, and links to Home only when Home has the watchlist', () => {
    const page = readFileSync(join(process.cwd(), 'src/app/(app)/investments/holding/[key]/page.tsx'), 'utf8');
    expect(page).toMatch(/features\.has\('investmentWatch'\) && symbol/);
    expect(page).toMatch(/\{watchSymbol && \(/);
    expect(page).toMatch(/!features\.has\('agent'\) && \(\s*<Link href="\/#watchlist"/);
    const list = readFileSync(join(process.cwd(), 'src/app/(app)/investments/page.tsx'), 'utf8');
    expect(list).toMatch(/features\.has\('investmentWatch'\) && !features\.has\('agent'\) && \(/);
  });
});
