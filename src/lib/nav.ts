import type { FeatureKey } from './features';

/**
 * Whether a nav link points at the page being shown. Home matches only `/`;
 * other links match their own path and anything under it (`/accounts/statements`
 * lights up Accounts) but not a longer name that merely starts the same way.
 */
export function isActivePath(path: string, href: string): boolean {
  if (href === '/') return path === '/';
  return path === href || path.startsWith(`${href}/`);
}

/**
 * Where each page sits on a phone: `bar` = the bottom bar, `more` = the bottom bar's More sheet,
 * `header` = an icon in the top bar. On a laptop every item is in the sidebar.
 */
export type MobilePlace = 'bar' | 'more' | 'header';

export type NavItem = {
  href: string;
  label: string;
  /** The bottom bar's shorter label. */
  short: string;
  color: string;
  mobile: MobilePlace;
  /** Shown only while this feature is on (Settings → Features). */
  feature?: FeatureKey;
  /** The sidebar's lower group (Notifications, Settings, Bug reports). */
  utility?: boolean;
};

/** Every page in the menus, in sidebar order. Shell.tsx adds the icons. */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Home', short: 'Home', color: 'var(--color-accent)', mobile: 'bar' },
  { href: '/transactions', label: 'Transactions', short: 'Activity', color: '#f59e0b', mobile: 'bar' },
  { href: '/cash-flow', label: 'Cash flow', short: 'Cash flow', color: '#10b981', mobile: 'bar' },
  { href: '/reports', label: 'Reports', short: 'Reports', color: '#eb6834', mobile: 'more' },
  { href: '/investments', label: 'Investments', short: 'Invest', color: '#6366f1', mobile: 'bar' },
  { href: '/news', label: 'News feed', short: 'News', color: '#0284c7', mobile: 'more', feature: 'news' },
  { href: '/forecast', label: 'Forecast', short: 'Forecast', color: '#8b5cf6', mobile: 'more', feature: 'forecast' },
  { href: '/accounts', label: 'Accounts', short: 'Accounts', color: '#0ea5e9', mobile: 'bar' },
  { href: '/mortgages', label: 'Mortgages', short: 'Mortgages', color: '#f43f5e', mobile: 'more' },
  { href: '/income', label: 'Income', short: 'Income', color: '#22c55e', mobile: 'more' },
  { href: '/upcoming', label: 'Upcoming', short: 'Upcoming', color: '#d946ef', mobile: 'more' },
  { href: '/notifications', label: 'Notifications', short: 'Alerts', color: 'var(--color-accent)', mobile: 'header', utility: true },
  { href: '/settings', label: 'Settings', short: 'Settings', color: '#64748b', mobile: 'more', utility: true },
  { href: '/bugs', label: 'Bug reports', short: 'Bugs', color: '#ef4444', mobile: 'more', utility: true, feature: 'bugReports' },
];

/** Pages with no menu item of their own, and the item they belong to. */
const BELONGS_TO: Record<string, string> = {
  '/review': '/transactions',
  '/receipts': '/transactions',
  '/getting-started': '/settings',
  '/oauth': '/accounts',
};

/** The items a person sees, given the features they have on. */
export const navFor = (features: readonly FeatureKey[]): NavItem[] =>
  NAV_ITEMS.filter((n) => !n.feature || features.includes(n.feature));

/**
 * The one menu item to highlight for a page: the longest item path the page is on or under (after
 * mapping pages like Review to their parent item), or null when no shown item fits.
 */
export function activeNavHref(path: string, hrefs: readonly string[]): string | null {
  const clean = path.split(/[?#]/)[0]!.replace(/(.)\/+$/, '$1') || '/';
  const alias = Object.entries(BELONGS_TO).find(([from]) => isActivePath(clean, from));
  const target = alias ? alias[1] : clean;
  let best: string | null = null;
  for (const href of hrefs) if (isActivePath(target, href) && (!best || href.length > best.length)) best = href;
  return best;
}

/**
 * The one thing to highlight on a phone: a bottom-bar item, `more` when the page is in the More
 * sheet, or a header icon's path. Null when no shown item fits.
 */
export function mobileActive(path: string, items: readonly NavItem[]): string | null {
  const href = activeNavHref(path, items.map((n) => n.href));
  if (!href) return null;
  return items.find((n) => n.href === href)!.mobile === 'more' ? 'more' : href;
}

/** How many tabs the phone's bottom bar has: its items, More, and Ask Tally when that's on. */
export const barTabCount = (items: readonly NavItem[], assistant: boolean): number =>
  items.filter((n) => n.mobile === 'bar').length + 1 + (assistant ? 1 : 0);

/**
 * The bottom bar's label size in px, so every label stays on one line at 390px: 11, or 10 once Ask
 * Tally makes the bar seven tabs wide (as iOS tab bars, and Ask's own label). At 11px in seven tabs
 * "Cash flow" wrapped onto two lines (QA 2026-12-18).
 */
export const barLabelPx = (tabs: number): 10 | 11 => (tabs >= 7 ? 10 : 11);

/** Pages full of columns and lists that may use a wider content area on a laptop. */
const WIDE = ['/transactions', '/review', '/cash-flow', '/reports', '/investments', '/accounts', '/bugs'];

/** How wide the content column may be on a laptop (it is always centred). */
export const contentWidth = (path: string): 'wide' | 'normal' => (WIDE.some((href) => isActivePath(path, href)) ? 'wide' : 'normal');
