import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Moving between pages keeps the page on screen until the next one is ready (with a thin progress bar
 * at the top), instead of flashing a loading skeleton over content already shown (QA 2026-12-18).
 *
 * A loading.tsx makes a Suspense boundary per page under it, so every move to another page under it
 * (a menu item, a detail page) showed its skeleton first. One Suspense in the (app) layout, which no
 * navigation re-creates, shows the skeleton only while the app first opens; on a navigation React
 * keeps the shown page instead of falling back to it.
 */
const root = join(__dirname, '../app/(app)');

function files(name: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry === name) out.push(`/${relative(root, full)}`);
    }
  };
  walk(root);
  return out;
}

describe('pages stay on screen while the next one loads', () => {
  it('has no loading.tsx under (app)', () => {
    expect(files('loading.tsx')).toEqual([]);
  });

  it('wraps every page in one Suspense with the page skeleton, for opening the app', () => {
    const layout = readFileSync(join(root, 'layout.tsx'), 'utf8');
    // Both shells (the usual one and the Tally agent's).
    expect(layout.match(/<Suspense fallback=\{<PageLoading \/>\}>\{children\}<\/Suspense>/g)).toHaveLength(2);
    // Never keyed by the address: a new key would make a new boundary, and its skeleton, per page.
    expect(layout).not.toMatch(/<Suspense[^>]*\bkey=/);
  });

  it('shows the progress bar on every page', () => {
    expect(readFileSync(join(root, 'layout.tsx'), 'utf8')).toMatch(/<NavProgress \/>/);
  });
});
