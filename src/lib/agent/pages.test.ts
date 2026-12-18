import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openPage, pageOf, PAGES, pagesFor, pagesForPrompt, SETTINGS_SECTIONS } from './pages';
import { PANEL_PAGE } from './panels';
import { NAV_ITEMS } from '@/lib/nav';

/**
 * The assistant must never send anyone to a page that doesn't exist (QA 2026-12-17: Gemini named a
 * "Net Worth tab"). These checks keep every page name and link it can give real.
 */

const root = join(__dirname, '..', '..', '..');
const routeFile = (href: string) => join(root, 'src', 'app', '(app)', ...href.split('/').filter(Boolean), 'page.tsx');
const labels = new Set<string>(Object.values(PAGES).map((p) => p.label));

/** The assistant's own code: Ask Tally, the Tally agent and their readers (tests left out). */
const sources = ['src/server/assistant', 'src/server/agent', 'src/lib/assistant', 'src/lib/agent'].flatMap((dir) =>
  readdirSync(join(root, dir))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => ({ file: `${dir}/${f}`, text: readFileSync(join(root, dir, f), 'utf8') })),
);

describe('pages the assistant may name', () => {
  it('are real routes', () => {
    for (const p of Object.values(PAGES)) expect(existsSync(routeFile(p.href)), p.href).toBe(true);
  });

  it('use the labels of the app’s own menu', () => {
    // The menu lives in src/lib/nav.ts (Shell and the agent's menu both read it).
    const nav = NAV_ITEMS.map(({ href, label }) => ({ href, label }));
    expect(nav.length).toBeGreaterThan(5);
    for (const item of nav) expect(pageOf(item.href)?.label, item.href).toBe(item.label);
  });

  it('are the only ones a panel opens', () => {
    for (const label of Object.values(PANEL_PAGE)) expect(labels.has(label), label).toBe(true);
  });

  it('are the only links and page names in the assistant’s replies and answers', () => {
    // Words after "on", "in" or "Open" that aren't a page: dates and names in examples.
    const notPages = new Set(['Nov', 'November', 'Dec', 'December', 'Monday', 'Robinhood', 'Tally']);
    const firstWords = new Set([...labels].map((l) => l.split(' ')[0]!));
    for (const { file, text } of sources) {
      for (const m of text.matchAll(/href: ['`]([^'`]*)['`]/g)) {
        const path = m[1]!.split('${')[0]!;
        expect(pageOf(path) ?? pageOf(path.replace(/\?.*$/, '')), `${file}: ${m[1]}`).toBeDefined();
      }
      for (const m of text.matchAll(/linkLabel: '([^']*)'/g)) {
        const label = m[1]!.replace(/^Open /, '');
        expect(labels.has(label) || label === 'the list', `${file}: ${m[1]}`).toBe(true);
      }
      for (const m of text.matchAll(/\b(?:on|in|Open) ([A-Z][a-z]+)/g)) {
        expect(firstWords.has(m[1]!) || notPages.has(m[1]!), `${file}: “${m[0]}”`).toBe(true);
      }
      for (const m of text.matchAll(/Settings → ([A-Z][a-z]+(?: [a-z]+)?)/g)) {
        expect(SETTINGS_SECTIONS.some((section) => m[1]!.startsWith(section)), `${file}: “${m[0]}”`).toBe(true);
      }
    }
  });

  it('are listed for Gemini, without the ones whose feature is off', () => {
    const off = pagesForPrompt(new Set());
    expect(off).toContain('Cash flow');
    expect(off).toContain('Accounts');
    expect(off).not.toContain('Forecast');
    expect(off).not.toMatch(/net worth tab/i);
    expect(pagesForPrompt(new Set(['forecast']))).toContain('Forecast');
    expect(pagesFor(new Set()).every((p) => !p.feature)).toBe(true);
    expect(openPage('settings')).toEqual({ href: '/settings', linkLabel: 'Open Settings' });
  });
});
