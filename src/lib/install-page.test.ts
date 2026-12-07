import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The install page (install/index.html, published as the public copy's docs/index.html) is plain
// HTML with no build, so these checks read it as text (bug #37).
const root = join(__dirname, '..', '..');
const page = readFileSync(join(root, 'install', 'index.html'), 'utf8');
const guide = join(root, 'install', 'guide');

describe('install page', () => {
  it('shows a picture for each screen, and every picture it names is there', () => {
    const named = [...page.matchAll(/pic\('([a-z0-9-]+)'/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThan(20);
    for (const name of named) expect(existsSync(join(guide, `${name}.jpg`)), name).toBe(true);
  });

  it('carries no picture it doesn’t use', () => {
    const named = new Set([...page.matchAll(/pic\('([a-z0-9-]+)'/g)].map((m) => `${m[1]}.jpg`));
    expect(readdirSync(guide).filter((f) => !named.has(f))).toEqual([]);
  });

  it('is published with its pictures', () => {
    const script = readFileSync(join(root, 'scripts', 'public-copy.sh'), 'utf8');
    expect(script).toContain('cp -R install/guide "$out/docs/guide"');
  });

  it('follows Plaid’s free trial, not the old Production request', () => {
    expect(page).not.toContain('overview/production');
    expect(page).toContain('dashboard.plaid.com/trial-plan');
    expect(page).toContain('up to 10 connections');
    expect(page).not.toMatch(/20 bank/);
  });

  it('tells people to turn off Neon’s Managed Better Auth and to pick Hobby', () => {
    expect(page).toContain('Managed Better Auth');
    expect(page).toContain('personal projects');
  });

  it('hands the setup key to Setup after a #, so it never reaches a server', () => {
    expect(page).toMatch(/\/setup\?name=\$\{[^}]+\}#key=\$\{encodeURIComponent\(state\.key\)\}/);
  });

  it('after Done, moves on to the next step, not back to one skipped earlier', () => {
    expect(page).toContain('STEPS.slice(at + 1).find(open) || STEPS.find(open)');
  });
});
