import type { Metadata } from 'next';
import { Suspense, type CSSProperties, type ReactNode } from 'react';
import { Shell } from '@/components/Shell';
import { AgentShell } from '@/components/agent/AgentShell';
import { getDb } from '@/db';
import { requireUser } from '@/server/auth';
import { unreadNotifications } from '@/server/inbox';
import { reviewCount } from '@/server/data';
import { refreshManualLoans } from '@/server/loans';
import { myFeatures } from '@/server/features';
import { getColorTheme, getThemeChoice } from '@/server/mutations';
import { DEFAULT_THEME, themeAttributes, themeIconBase } from '@/lib/themes';
import { appName as currentAppName } from '@/lib/app-name';
import { aboutMinutes } from '@/lib/getting-started';
import { gettingStarted } from '@/server/self-host';
import { isSelfHosted } from '@/server/setup-key';
import { SetupBanner } from '@/components/GettingStarted';
import { NavProgress, PageLoading } from '@/components/Loading';

// Connecting a bank pulls up to two years of history, which can take a while.
export const maxDuration = 300;

/**
 * "Use for the app icon too" (Settings → Features): the browser tab icon, the iPhone home-screen icon
 * and the install manifest switch to the color theme's icon. Already-installed iPhone apps keep the icon
 * they were added with; Android picks up the new manifest icon on its own after a while.
 */
export async function generateMetadata(): Promise<Metadata> {
  const user = await requireUser();
  const { theme, appIcon } = await getThemeChoice(await getDb(), user.id);
  if (!appIcon || theme === DEFAULT_THEME) return {};
  const base = themeIconBase(theme);
  return {
    manifest: `${base}manifest.webmanifest`,
    icons: {
      icon: [{ url: `${base}icon-192.png`, sizes: '192x192', type: 'image/png' }],
      apple: [{ url: `${base}apple-180.png`, sizes: '180x180', type: 'image/png' }],
    },
  };
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const db = await getDb();
  // Manual mortgages: move each balance along its payment schedule to today.
  await refreshManualLoans(db);
  const [count, unread, features, theme, setup] = await Promise.all([
    reviewCount(db),
    unreadNotifications(db, user.id),
    myFeatures(),
    getColorTheme(db, user.id),
    // An installer copy (bug #34): a reminder of the setup steps left, until they're done.
    isSelfHosted() ? gettingStarted(db, user.id) : null,
  ]);
  const name = currentAppName();
  const banner =
    setup && !setup.complete ? (
      <SetupBanner text={`${setup.left} setup step${setup.left === 1 ? '' : 's'} left · ${aboutMinutes(setup.minutesLeft)}`} />
    ) : null;
  // The color theme (Settings → Features) sets the accent colors for everything inside.
  const { style, ...attributes } = themeAttributes(theme);
  return (
    <div {...attributes} style={style as CSSProperties | undefined} className="min-h-dvh bg-bg text-ink">
      {/* Moving between pages, the page on screen stays until the next one is ready and a thin bar at
          the top shows it's on its way (QA 2026-12-18: a loading.tsx skeleton flashed over content
          already on screen). The skeleton below is only for opening the app, before anything shows:
          one Suspense around every page, never re-created by a navigation, so React keeps the page
          shown while the next one loads instead of falling back to it. Don't add loading.tsx files
          under (app): each makes a new boundary per page, which shows its skeleton on every visit. */}
      <Suspense fallback={null}>
        <NavProgress />
      </Suspense>
      {/* Tally agent (bug #35): Home is a chat and the pages sit behind a menu. */}
      {features.has('agent') ? (
        <AgentShell unread={unread} features={[...features]} appName={name}>
          {banner}
          <Suspense fallback={<PageLoading />}>{children}</Suspense>
        </AgentShell>
      ) : (
        <Shell reviewCount={count} unread={unread} features={[...features]} appName={name}>
          {banner}
          <Suspense fallback={<PageLoading />}>{children}</Suspense>
        </Shell>
      )}
    </div>
  );
}
