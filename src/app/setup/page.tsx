import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { appName } from '@/lib/app-name';
import { cleanAppName } from '@/lib/getting-started';
import { needsSetup } from '@/server/self-host';
import { isSelfHosted, SETUP_COOKIE, setupCookieValue } from '@/server/setup-key';
import { SetupForm } from './SetupForm';

export const metadata = { title: 'Setup' };
export const dynamic = 'force-dynamic';

/**
 * The first page of a copy made with the installer (bug #34): prove it's yours with the setup key,
 * then name the app, list the household and make your account. Closed once anyone has signed up.
 */
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ name?: string }> }) {
  // The install page passes the name picked there (step 4).
  const picked = (await searchParams).name;
  if (!isSelfHosted() || !(await needsSetup(await getDb()))) redirect('/login');
  const unlocked = (await cookies()).get(SETUP_COOKIE)?.value === setupCookieValue();
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-8">
      <div className="card w-full max-w-md p-6 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wide text-accent">Step 6 of the install · about 5 min</p>
        <h1 className="mt-1 text-xl font-bold tracking-tight">Set up your app</h1>
        <p className="mb-6 mt-1 text-sm text-muted">
          Your app is live. Prove it’s yours, then make your account. Everything you enter stays in your own database.
        </p>
        <SetupForm unlocked={unlocked} defaultName={picked ? cleanAppName(picked) : appName()} />
      </div>
    </main>
  );
}
