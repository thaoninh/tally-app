import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('phone fixes from the 2026-12-18 staging check', () => {
  it('Cash flow’s top tiles show the whole amount: sized to the screen, never cut with “…”', () => {
    const page = read('src/app/(app)/cash-flow/page.tsx');
    const amount = /<p className=\{`num mt-0\.5 ([^`]*)`\} data-testid=\{`lead-/.exec(page)?.[1];
    expect(amount).toBeDefined();
    expect(amount).not.toContain('truncate');
    expect(amount).toContain('whitespace-nowrap');
    expect(amount).toContain('text-[length:min(1rem,3.75vw)]');
  });

  it('Accounts says where Statement import is when it’s off, on every screen size', () => {
    const page = read('src/app/(app)/accounts/page.tsx');
    expect(page).toMatch(/\{!statements && \(\s*<p className="mt-3 text-xs text-muted" data-testid="statements-off-hint">/);
    expect(page).toContain('href="/settings#features"');
    expect(read('src/app/(app)/settings/page.tsx')).toContain('id="features"');
  });
});
