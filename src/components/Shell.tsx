'use client';

import {
  ArrowLeftRight,
  Banknote,
  BarChart3,
  Bell,
  Bug,
  CalendarClock,
  House,
  Landmark,
  LineChart,
  type LucideIcon,
  MoreHorizontal,
  Newspaper,
  PieChart,
  Settings,
  Telescope,
  Wallet,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { FeatureKey } from '@/lib/features';
import { activeNavHref, barLabelPx, barTabCount, contentWidth, mobileActive, NAV_ITEMS, navFor, type NavItem } from '@/lib/nav';
import { AskTallyButton } from './AskTally';
import { ReportBugButton } from './BugReports';
import { FeaturesProvider } from './Features';
import { NavIcon } from './Loading';

const ICONS: Record<string, LucideIcon> = {
  '/': House,
  '/transactions': ArrowLeftRight,
  '/cash-flow': PieChart,
  '/reports': BarChart3,
  '/investments': LineChart,
  '/news': Newspaper,
  '/forecast': Telescope,
  '/accounts': Banknote,
  '/mortgages': Landmark,
  '/income': Wallet,
  '/upcoming': CalendarClock,
  '/notifications': Bell,
  '/settings': Settings,
  '/bugs': Bug,
};
const iconFor = (href: string): LucideIcon => ICONS[href] ?? House;

type ShellNavItem = { href: string; label: string; short: string; color: string; icon: LucideIcon } & ({} | { feature: FeatureKey });

/** The main pages with their icons (the Tally agent's ☰ menu lists these too). Order and places: src/lib/nav.ts. */
export const NAV: readonly ShellNavItem[] = NAV_ITEMS.filter((n) => !n.utility).map(({ href, label, short, color, feature }) => ({
  href,
  label,
  short,
  color,
  icon: iconFor(href),
  ...(feature ? { feature } : {}),
}));


function Badge({ n, className = '' }: { n: number; className?: string }) {
  if (n <= 0) return null;
  return (
    <span className={`rounded-full bg-accent px-1.5 text-[11px] font-bold leading-[18px] text-accent-ink ${className}`}>{n > 99 ? '99+' : n}</span>
  );
}

const tint = (color: string) => ({ '--nav': color }) as CSSProperties;

/** The letter in the small badge beside the app's name. */
const appInitial = (name: string) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? 'T').toUpperCase();

/**
 * The phone's More sheet: every page that isn't in the bottom bar, with its icon and name, the open
 * page highlighted. Closes on a tap outside, Escape, or when a page opens.
 */
function MoreSheet({ items, active, reviewCount, onClose }: { items: NavItem[]; active: string | null; reviewCount: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('a')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="More pages">
      <button type="button" aria-label="Close menu" tabIndex={-1} className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={ref}
        className="sheet pb-safe-pad px-safe absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-line bg-surface pt-3 shadow-2xl"
      >
        <div className="mb-1 flex items-center justify-between px-4">
          <h2 className="text-base font-semibold">More</h2>
          <button type="button" onClick={onClose} aria-label="Close" title="Close" className="grid size-11 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <ul className="grid grid-cols-3 gap-1 px-3 pb-2">
          {items.map(({ href, label, color }) => (
            <li key={href}>
              <Link
                href={href}
                onClick={onClose}
                style={tint(color)}
                aria-current={active === href ? 'page' : undefined}
                className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-2xl px-1 py-3 text-center text-xs font-medium text-ink transition hover:bg-surface-2 aria-[current=page]:bg-[color-mix(in_srgb,var(--nav)_16%,transparent)] aria-[current=page]:text-[var(--nav)] aria-[current=page]:ring-1 aria-[current=page]:ring-[color-mix(in_srgb,var(--nav)_45%,transparent)]"
              >
                <span className="relative">
                  <NavIcon icon={iconFor(href)} className="size-6 text-[var(--nav)]" />
                  {href === '/transactions' && reviewCount > 0 && <Badge n={reviewCount} className="absolute -right-3 -top-2" />}
                </span>
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function Shell({
  children,
  reviewCount,
  unread = 0,
  features,
  appName = 'Tally',
}: {
  children: ReactNode;
  reviewCount: number;
  unread?: number;
  /** Tally, or the name an installer copy picked (bug #34). */
  appName?: string;
  /** The features the signed-in person has on (Settings → Features). */
  features: FeatureKey[];
}) {
  const path = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const items = navFor(features);
  // Exactly one item is highlighted for any page (src/lib/nav.ts): Review lights up Transactions.
  const current = activeNavHref(path, items.map((n) => n.href));
  const phoneCurrent = mobileActive(path, items);
  const main = items.filter((n) => !n.utility);
  const utility = items.filter((n) => n.utility);
  const bar = items.filter((n) => n.mobile === 'bar');
  const more = items.filter((n) => n.mobile === 'more');
  const bugs = features.includes('bugReports');
  const assistant = features.includes('assistant');
  const labelPx = barLabelPx(barTabCount(items, assistant));
  const wide = contentWidth(path) === 'wide';

  // A page opened (from the sheet or anywhere else): the sheet closes.
  useEffect(() => setMoreOpen(false), [path]);

  const sidebarLink = ({ href, label, color }: NavItem) => (
    <Link
      key={href}
      href={href}
      style={tint(color)}
      aria-current={current === href ? 'page' : undefined}
      className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-[color-mix(in_srgb,var(--nav)_14%,transparent)] aria-[current=page]:text-ink"
    >
      <NavIcon icon={iconFor(href)} className="size-5 text-[var(--nav)]" />
      {label}
      {href === '/transactions' && reviewCount > 0 && (
        <span className="ml-auto rounded-full bg-warn-soft px-2 text-xs font-semibold text-warn" title={`${reviewCount} to review`}>
          {reviewCount}
        </span>
      )}
      {href === '/notifications' && <Badge n={unread} className="ml-auto" />}
    </Link>
  );

  return (
    <div className="md:flex">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col overflow-y-auto border-r border-line bg-surface px-3 py-5 md:flex">
        <Link href="/" className="mb-6 flex items-center gap-2 px-3">
          <span className="grid size-8 place-items-center rounded-lg bg-accent text-sm font-extrabold text-accent-ink">
            {appInitial(appName)}
          </span>
          <span className="truncate text-lg font-bold tracking-tight">{appName}</span>
        </Link>
        <nav className="flex flex-1 flex-col gap-1" aria-label="Main">
          {main.map(sidebarLink)}
        </nav>
        {assistant && <AskTallyButton variant="sidebar" />}
        <nav className="flex flex-col gap-1" aria-label="Account">
          {utility.map(sidebarLink)}
        </nav>
        {bugs && <ReportBugButton />}
      </aside>

      <div className="min-w-0 flex-1">
        <header className="px-safe sticky top-0 z-20 border-b border-line bg-bg/90 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur md:hidden">
          <div className="flex items-center justify-between px-4 pb-2">
            <Link href="/" className="flex min-h-11 min-w-0 items-center gap-2">
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent text-xs font-extrabold text-accent-ink">
                {appInitial(appName)}
              </span>
              <span className="truncate font-bold tracking-tight">{appName}</span>
            </Link>
            <span className="flex items-center gap-1">
              {bugs && <ReportBugButton compact />}
              <Link
                href="/notifications"
                aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
                title="Notifications"
                style={tint('var(--color-accent)')}
                aria-current={phoneCurrent === '/notifications' ? 'page' : undefined}
                className="relative grid size-11 place-items-center rounded-full text-muted transition hover:text-ink aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent"
              >
                <NavIcon icon={Bell} className="size-5" />
                <Badge n={unread} className="absolute right-0 top-0.5" />
              </Link>
            </span>
          </div>
        </header>
        <main className={`mx-auto w-full px-4 pb-28 pt-5 sm:px-6 md:pb-12 md:pt-8 ${wide ? 'max-w-7xl' : 'max-w-5xl'}`}>
          <FeaturesProvider enabled={features}>{children}</FeaturesProvider>
        </main>
      </div>

      <nav aria-label="Main" className="pb-safe px-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur md:hidden">
        {/* Ask Tally is a tab in this bar, not a button over the page, so it never covers what's on it. */}
        <div className="grid" style={{ gridTemplateColumns: `repeat(${barTabCount(items, assistant)}, minmax(0, 1fr))` }}>
          {bar.map(({ href, short, color }) => (
            <Link
              key={href}
              href={href}
              style={tint(color)}
              aria-current={phoneCurrent === href ? 'page' : undefined}
              className="group relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[11px] font-medium text-muted aria-[current=page]:text-[var(--nav)]"
            >
              <span className="rounded-full px-2.5 py-0.5 group-aria-[current=page]:bg-[color-mix(in_srgb,var(--nav)_16%,transparent)]">
                <NavIcon icon={iconFor(href)} className="size-6" />
              </span>
              {/* One line: the size steps down to 10px when Ask Tally makes the bar seven tabs wide (barLabelPx). */}
              <span className={`max-w-full truncate leading-tight ${labelPx === 10 ? 'text-[10px]' : 'text-[11px]'}`}>{short}</span>
              {href === '/transactions' && reviewCount > 0 && (
                <span className="absolute right-[14%] top-1 min-w-4 rounded-full bg-warn px-1 text-center text-[10px] font-bold leading-4 text-white" aria-label={`${reviewCount} to review`}>
                  {reviewCount > 99 ? '99+' : reviewCount}
                </span>
              )}
            </Link>
          ))}
          {assistant && <AskTallyButton variant="tab" />}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-label={phoneCurrent === 'more' ? `More pages (now on ${more.find((n) => n.href === current)?.label ?? 'one of them'})` : 'More pages'}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-current={phoneCurrent === 'more' ? 'page' : undefined}
            style={tint(more.find((n) => n.href === current)?.color ?? 'var(--color-accent)')}
            className="group relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[11px] font-medium text-muted aria-[current=page]:text-[var(--nav)]"
          >
            <span className="rounded-full px-2.5 py-0.5 group-aria-[current=page]:bg-[color-mix(in_srgb,var(--nav)_16%,transparent)]">
              <MoreHorizontal className="size-6" aria-hidden />
            </span>
            <span className={`max-w-full truncate leading-tight ${labelPx === 10 ? 'text-[10px]' : 'text-[11px]'}`}>More</span>
          </button>
        </div>
      </nav>
      {moreOpen && <MoreSheet items={more} active={current} reviewCount={reviewCount} onClose={closeMore} />}
    </div>
  );
}
