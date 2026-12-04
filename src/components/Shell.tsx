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
  Newspaper,
  PieChart,
  Settings,
  Telescope,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';
import type { FeatureKey } from '@/lib/features';
import { isActivePath } from '@/lib/nav';
import { AskTallyButton } from './AskTally';
import { ReportBugButton } from './BugReports';
import { FeaturesProvider } from './Features';
import { NavIcon } from './Loading';

export const NAV = [
  { href: '/', label: 'Home', short: 'Home', icon: House, color: 'var(--color-accent)' },
  { href: '/transactions', label: 'Transactions', short: 'Activity', icon: ArrowLeftRight, color: '#f59e0b' },
  { href: '/cash-flow', label: 'Cash flow', short: 'Cash flow', icon: PieChart, color: '#10b981' },
  { href: '/reports', label: 'Reports', short: 'Reports', icon: BarChart3, color: '#eb6834' },
  { href: '/investments', label: 'Investments', short: 'Invest', icon: LineChart, color: '#6366f1' },
  { href: '/news', label: 'News feed', short: 'News', icon: Newspaper, color: '#0284c7', feature: 'news' },
  { href: '/forecast', label: 'Forecast', short: 'Forecast', icon: Telescope, color: '#8b5cf6', feature: 'forecast' },
  { href: '/accounts', label: 'Accounts', short: 'Accounts', icon: Banknote, color: '#0ea5e9' },
  { href: '/mortgages', label: 'Mortgages', short: 'Mortgages', icon: Landmark, color: '#f43f5e' },
  { href: '/income', label: 'Income', short: 'Income', icon: Wallet, color: '#22c55e' },
  { href: '/upcoming', label: 'Upcoming', short: 'Upcoming', icon: CalendarClock, color: '#d946ef' },
] as const satisfies readonly { href: string; label: string; short: string; icon: unknown; color: string; feature?: FeatureKey }[];

/** Pages where phones show the round Ask Tally button (the header has no room for another icon). */
const ASK_PAGES = ['/', '/transactions', '/income'];

/** The phone's bottom bar has room for six; the rest are in the header. */
const MOBILE_NAV = NAV.filter((n) => n.href !== '/mortgages' && n.href !== '/news' && n.href !== '/upcoming' && n.href !== '/income' && n.href !== '/reports');

function Badge({ n, className = '' }: { n: number; className?: string }) {
  if (n <= 0) return null;
  return (
    <span className={`rounded-full bg-accent px-1.5 text-[11px] font-bold leading-[18px] text-accent-ink ${className}`}>{n > 99 ? '99+' : n}</span>
  );
}

const tint = (color: string) => ({ '--nav': color }) as CSSProperties;

const active = isActivePath;

/**
 * An icon in the phone header. The open page's icon sits in a pill tinted with
 * its own color (like the bottom bar), so it's clear which page is showing.
 */
function HeaderLink({
  href,
  label,
  color,
  path,
  className = '',
  children,
}: {
  href: string;
  label: string;
  color: string;
  path: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      style={tint(color)}
      aria-current={active(path, href) ? 'page' : undefined}
      className={`relative flex items-center gap-1.5 rounded-full p-2 text-muted transition hover:text-ink aria-[current=page]:bg-[color-mix(in_srgb,var(--nav)_18%,transparent)] aria-[current=page]:text-[var(--nav)] aria-[current=page]:ring-1 aria-[current=page]:ring-[color-mix(in_srgb,var(--nav)_45%,transparent)] ${className}`}
    >
      {children}
    </Link>
  );
}

const navColor = (href: string) => NAV.find((n) => n.href === href)?.color ?? 'var(--color-accent)';

/** The letter in the small badge beside the app's name. */
const appInitial = (name: string) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? 'T').toUpperCase();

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
  const on = (f?: FeatureKey) => !f || features.includes(f);
  const nav = NAV.filter((n) => on('feature' in n ? n.feature : undefined));
  const mobileNav = MOBILE_NAV.filter((n) => on('feature' in n ? n.feature : undefined));
  const bugs = on('bugReports');
  const assistant = on('assistant');
  return (
    <div className="md:flex">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-surface px-3 py-5 md:flex">
        <Link href="/" className="mb-6 flex items-center gap-2 px-3">
          <span className="grid size-8 place-items-center rounded-lg bg-accent text-sm font-extrabold text-accent-ink">
            {appInitial(appName)}
          </span>
          <span className="truncate text-lg font-bold tracking-tight">{appName}</span>
        </Link>
        <nav className="flex flex-1 flex-col gap-1" aria-label="Main">
          {nav.map(({ href, label, icon: Icon, color }) => (
            <Link
              key={href}
              href={href}
              style={tint(color)}
              aria-current={active(path, href) ? 'page' : undefined}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-[color-mix(in_srgb,var(--nav)_14%,transparent)] aria-[current=page]:text-ink"
            >
              <NavIcon icon={Icon} className="size-5 text-[var(--nav)]" />
              {label}
              {href === '/transactions' && reviewCount > 0 && (
                <span className="ml-auto rounded-full bg-warn-soft px-2 text-xs font-semibold text-warn">
                  {reviewCount}
                </span>
              )}
            </Link>
          ))}
        </nav>
        {assistant && <AskTallyButton variant="sidebar" />}
        <Link
          href="/notifications"
          aria-current={active(path, '/notifications') ? 'page' : undefined}
          className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent"
        >
          <NavIcon icon={Bell} className="size-5" />
          Notifications
          <Badge n={unread} className="ml-auto" />
        </Link>
        <Link
          href="/settings"
          aria-current={active(path, '/settings') ? 'page' : undefined}
          className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent"
        >
          <NavIcon icon={Settings} className="size-5" />
          Settings
        </Link>
        {bugs && (
          <>
            <Link
              href="/bugs"
              aria-current={active(path, '/bugs') ? 'page' : undefined}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent"
            >
              <NavIcon icon={Bug} className="size-5" />
              Bug reports
            </Link>
            <ReportBugButton />
          </>
        )}
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-bg/90 px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur md:hidden">
          <Link href="/" className="flex items-center gap-2">
            <span className="grid size-7 place-items-center rounded-lg bg-accent text-xs font-extrabold text-accent-ink">
              {appInitial(appName)}
            </span>
            <span className="truncate font-bold tracking-tight">{appName}</span>
          </Link>
          <span className="flex items-center gap-1">
            <HeaderLink href="/mortgages" label="Mortgages" color={navColor('/mortgages')} path={path} className="px-3 py-1.5 text-sm font-medium max-[419px]:px-2.5">
              <NavIcon icon={Landmark} className="size-4 text-[var(--nav)]" />
              <span className="max-[419px]:sr-only">Mortgages</span>
            </HeaderLink>
            <HeaderLink href="/reports" label="Reports" color={navColor('/reports')} path={path}>
              <NavIcon icon={BarChart3} className="size-5 text-[var(--nav)]" />
            </HeaderLink>
            <HeaderLink href="/income" label="Income" color={navColor('/income')} path={path}>
              <NavIcon icon={Wallet} className="size-5 text-[var(--nav)]" />
            </HeaderLink>
            <HeaderLink href="/upcoming" label="Upcoming" color={navColor('/upcoming')} path={path}>
              <NavIcon icon={CalendarClock} className="size-5 text-[var(--nav)]" />
            </HeaderLink>
            <HeaderLink
              href="/notifications"
              label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
              color="var(--color-accent)"
              path={path}
            >
              <NavIcon icon={Bell} className="size-5" />
              <Badge n={unread} className="absolute -right-0.5 top-0" />
            </HeaderLink>
            {bugs && <ReportBugButton compact />}
            <HeaderLink href="/settings" label="Settings" color="var(--color-accent)" path={path}>
              <NavIcon icon={Settings} className="size-5" />
            </HeaderLink>
          </span>
        </header>
        <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-5 sm:px-6 md:pb-12 md:pt-8">
          <FeaturesProvider enabled={features}>{children}</FeaturesProvider>
        </main>
        {assistant && ASK_PAGES.includes(path) && <AskTallyButton variant="floating" />}
      </div>

      <nav
        aria-label="Main"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur md:hidden"
      >
        <div className="grid" style={{ gridTemplateColumns: `repeat(${mobileNav.length}, minmax(0, 1fr))` }}>
          {mobileNav.map(({ href, short, icon: Icon, color }) => (
            <Link
              key={href}
              href={href}
              style={tint(color)}
              aria-current={active(path, href) ? 'page' : undefined}
              className="group relative flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium text-muted aria-[current=page]:text-[var(--nav)] sm:text-[11px]"
            >
              <span className="rounded-full px-3 py-0.5 group-aria-[current=page]:bg-[color-mix(in_srgb,var(--nav)_16%,transparent)]">
                <NavIcon icon={Icon} className="size-6" />
              </span>
              {short}
              {href === '/transactions' && reviewCount > 0 && (
                <span className="absolute right-[14%] top-1 min-w-4 rounded-full bg-warn px-1 text-center text-[10px] font-bold leading-4 text-white">
                  {reviewCount > 99 ? '99+' : reviewCount}
                </span>
              )}
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}
