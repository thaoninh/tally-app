import type { FeatureKey } from '@/lib/features';

/**
 * The pages Tally's assistant (Ask Tally and the Tally agent) may name or link to, with the labels the
 * app's own menus use (src/components/Shell.tsx `NAV`). Answers, panels, card links and the Gemini
 * prompts all take page names from here, so the assistant can't send anyone to a tab that doesn't
 * exist (QA 2026-12-17: Gemini sent someone to a "Net Worth tab"). A test checks every href is a real
 * route and every label matches the menu.
 */
export const PAGES = {
  home: { href: '/', label: 'Home' },
  transactions: { href: '/transactions', label: 'Transactions' },
  cashFlow: { href: '/cash-flow', label: 'Cash flow' },
  reports: { href: '/reports', label: 'Reports' },
  investments: { href: '/investments', label: 'Investments' },
  news: { href: '/news', label: 'News feed', feature: 'news' },
  forecast: { href: '/forecast', label: 'Forecast', feature: 'forecast' },
  accounts: { href: '/accounts', label: 'Accounts' },
  mortgages: { href: '/mortgages', label: 'Mortgages' },
  income: { href: '/income', label: 'Income' },
  upcoming: { href: '/upcoming', label: 'Upcoming' },
  receipts: { href: '/receipts', label: 'Receipts', feature: 'receipts' },
  notifications: { href: '/notifications', label: 'Notifications' },
  settings: { href: '/settings', label: 'Settings' },
  bugs: { href: '/bugs', label: 'Bug reports', feature: 'bugReports' },
} as const satisfies Record<string, { href: string; label: string; feature?: FeatureKey }>;

export type PageKey = keyof typeof PAGES;
type Page = { href: string; label: string; feature?: FeatureKey };

/** Sections of Settings an answer may point to, as "Settings → Categories". */
export const SETTINGS_SECTIONS = ['Features', 'Categories', 'Rules', 'Business investment', 'Notifications', 'Household'] as const;

/** "Open Accounts" and its link, for a reply card. */
export const openPage = (key: PageKey) => ({ href: PAGES[key].href as string, linkLabel: `Open ${PAGES[key].label}` });

/** The pages this person has (a page whose feature is off isn't offered). */
export function pagesFor(features: ReadonlySet<string>): Page[] {
  return (Object.values(PAGES) as Page[]).filter((p) => !p.feature || features.has(p.feature));
}

/** The line a Gemini prompt gets, so it names only real pages. */
export function pagesForPrompt(features: ReadonlySet<string>): string {
  const names = pagesFor(features).map((p) => p.label);
  return (
    `Pages in this app (use only these names when you point somewhere, and never mention any other tab, page or screen): ${names.join(', ')}. ` +
    `Settings has these sections: ${SETTINGS_SECTIONS.join(', ')} (write them as “Settings → Categories”).`
  );
}

/** The page a link goes to, by its path (query string ignored), or undefined when it isn't one of ours. */
export function pageOf(href: string): Page | undefined {
  const path = href.split(/[?#]/)[0]!;
  return (Object.values(PAGES) as Page[]).find((p) => p.href === path);
}
