import type { ReactNode } from 'react';
import { Shell } from '@/components/Shell';
import { AgentShell } from '@/components/agent/AgentShell';
import { getDb } from '@/db';
import { requireUser } from '@/server/auth';
import { unreadNotifications } from '@/server/inbox';
import { reviewCount } from '@/server/data';
import { refreshManualLoans } from '@/server/loans';
import { myFeatures } from '@/server/features';
import { getColorTheme } from '@/server/mutations';
import { appName as currentAppName } from '@/lib/app-name';
import { aboutMinutes } from '@/lib/getting-started';
import { gettingStarted } from '@/server/self-host';
import { isSelfHosted } from '@/server/setup-key';
import { SetupBanner } from '@/components/GettingStarted';

// Connecting a bank pulls up to two years of history, which can take a while.
export const maxDuration = 300;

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
  return (
    <div data-theme={theme} className="min-h-dvh bg-bg text-ink">
      {/* Tally agent (bug #35): Home is a chat and the pages sit behind a menu. */}
      {features.has('agent') ? (
        <AgentShell unread={unread} features={[...features]} appName={name}>
          {banner}
          {children}
        </AgentShell>
      ) : (
        <Shell reviewCount={count} unread={unread} features={[...features]} appName={name}>
          {banner}
          {children}
        </Shell>
      )}
    </div>
  );
}
