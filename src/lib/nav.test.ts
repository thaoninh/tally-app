import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FEATURES } from './features';
import { activeNavHref, barLabelPx, barTabCount, contentWidth, isActivePath, mobileActive, NAV_ITEMS, navFor } from './nav';

describe('isActivePath', () => {
  it('matches Home only on the root', () => {
    expect(isActivePath('/', '/')).toBe(true);
    expect(isActivePath('/cash-flow', '/')).toBe(false);
  });

  it('matches the page and pages under it', () => {
    expect(isActivePath('/reports', '/reports')).toBe(true);
    expect(isActivePath('/accounts/statements', '/accounts')).toBe(true);
    expect(isActivePath('/settings', '/settings')).toBe(true);
  });

  it('does not match a different page', () => {
    expect(isActivePath('/cash-flow', '/reports')).toBe(false);
    expect(isActivePath('/income', '/upcoming')).toBe(false);
  });

  it('does not match a longer path that only shares a prefix', () => {
    expect(isActivePath('/incomes', '/income')).toBe(false);
    expect(isActivePath('/notifications-old', '/notifications')).toBe(false);
  });
});

/** Every page under app/(app), as a path with a sample value in each [param]. */
function appRoutes(): string[] {
  const root = join(__dirname, '../app/(app)');
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === 'page.tsx') {
        const rel = relative(root, dir).split(sep).filter(Boolean).filter((p) => !p.startsWith('('));
        // A catch-all ([...missing], the 404 inside the app) is not a page of its own.
        if (rel.some((p) => p.startsWith('[...'))) continue;
        out.push(`/${rel.map((p) => (p.startsWith('[') ? 'x' : p)).join('/')}`);
      }
    }
  };
  walk(root);
  return out.sort();
}

const everything = FEATURES.map((f) => f.key);
const all = navFor(everything);
const hrefs = all.map((n) => n.href);

describe('one highlighted menu item for every page', () => {
  const routes = appRoutes();

  it('finds the app pages', () => {
    expect(routes).toContain('/');
    expect(routes).toContain('/review');
    expect(routes.length).toBeGreaterThan(20);
  });

  for (const route of routes) {
    it(`${route} lights up exactly one item, on a laptop and on a phone`, () => {
      const active = activeNavHref(route, hrefs);
      expect(active, route).not.toBeNull();
      // Only one item claims the page (the longest match wins, so no two can both be "current").
      expect(all.filter((n) => n.href === active)).toHaveLength(1);
      const phone = mobileActive(route, all);
      const bar = all.filter((n) => n.mobile === 'bar').map((n) => n.href);
      const header = all.filter((n) => n.mobile === 'header').map((n) => n.href);
      expect([...bar, ...header, 'more']).toContain(phone);
    });
  }

  it('maps pages without their own item to their parent', () => {
    expect(activeNavHref('/review', hrefs)).toBe('/transactions');
    expect(activeNavHref('/receipts', hrefs)).toBe('/transactions');
    expect(activeNavHref('/getting-started', hrefs)).toBe('/settings');
    expect(activeNavHref('/oauth', hrefs)).toBe('/accounts');
    expect(activeNavHref('/settings/report-gaps', hrefs)).toBe('/settings');
    expect(activeNavHref('/cash-flow/detail', hrefs)).toBe('/cash-flow');
    expect(activeNavHref('/accounts/cards/products/x', hrefs)).toBe('/accounts');
  });

  it('ignores a query string or a trailing slash', () => {
    expect(activeNavHref('/transactions?ids=1,2', hrefs)).toBe('/transactions');
    expect(activeNavHref('/reports/', hrefs)).toBe('/reports');
  });

  it('puts More-sheet pages on the More button on a phone', () => {
    expect(mobileActive('/mortgages', all)).toBe('more');
    expect(mobileActive('/settings', all)).toBe('more');
    expect(mobileActive('/review', all)).toBe('/transactions');
    expect(mobileActive('/notifications', all)).toBe('/notifications');
    expect(mobileActive('/', all)).toBe('/');
  });

  it('highlights nothing for a page whose feature is off', () => {
    const none = navFor([]);
    expect(activeNavHref('/forecast', none.map((n) => n.href))).toBeNull();
    expect(mobileActive('/forecast', none)).toBeNull();
  });
});

describe('phone menus', () => {
  it('reach every page through a labeled item', () => {
    for (const n of NAV_ITEMS) {
      expect(['bar', 'more', 'header']).toContain(n.mobile);
      expect(n.label.length).toBeGreaterThan(0);
      expect(n.short.length).toBeLessThanOrEqual(9);
    }
  });

  it('keep the bottom bar to five items plus More', () => {
    expect(all.filter((n) => n.mobile === 'bar')).toHaveLength(5);
  });

  it('lists each page once', () => {
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('contentWidth', () => {
  it('lets list-heavy pages use a wider column', () => {
    expect(contentWidth('/transactions')).toBe('wide');
    expect(contentWidth('/cash-flow/detail')).toBe('wide');
    expect(contentWidth('/')).toBe('normal');
    expect(contentWidth('/settings')).toBe('normal');
  });
});

describe('bottom bar labels', () => {
  // Inter at weight 500 (the bar's font), width of each character in em, measured in Chromium.
  const EM: Record<string, number> = {
    ' ': 0.27, A: 0.71, C: 0.73, H: 0.74, I: 0.27, M: 0.91, a: 0.57, c: 0.58, e: 0.59, f: 0.38, h: 0.6, i: 0.25, k: 0.56,
    l: 0.25, m: 0.89, n: 0.6, o: 0.6, r: 0.39, s: 0.54, t: 0.34, u: 0.6, v: 0.57, w: 0.83, y: 0.58,
  };
  const width = (text: string, px: number) =>
    [...text].reduce((sum, ch) => {
      expect(EM[ch], `no width for "${ch}" in "${text}"`).toBeDefined();
      return sum + EM[ch]! * px;
    }, 0);

  it('counts the tabs: bar items, More, and Ask Tally when it is on', () => {
    expect(barTabCount(all, false)).toBe(6);
    expect(barTabCount(all, true)).toBe(7);
  });

  for (const screen of [390, 375]) {
    for (const assistant of [false, true]) {
      it(`fit on one line at ${screen}px with ${assistant ? 'Ask Tally on (7 tabs)' : '6 tabs'}`, () => {
        const tabs = barTabCount(all, assistant);
        const px = barLabelPx(tabs);
        // Each tab is an equal share of the screen, less its 2px padding each side.
        const room = screen / tabs - 4;
        for (const label of [...all.filter((n) => n.mobile === 'bar').map((n) => n.short), 'More', ...(assistant ? ['Ask'] : [])]) {
          expect(width(label, px), `"${label}" at ${px}px in ${room.toFixed(1)}px`).toBeLessThanOrEqual(room);
        }
      });
    }
  }
});
