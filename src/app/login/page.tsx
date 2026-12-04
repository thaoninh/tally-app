import { redirect } from 'next/navigation';
import { currentUser, googleLoginEnabled, passwordLoginEnabled } from '@/server/auth';
import { LoginForm } from './LoginForm';
import { getDb } from '@/db';
import { appName } from '@/lib/app-name';
import { needsSetup } from '@/server/self-host';

export const metadata = { title: 'Sign in' };

export default async function LoginPage() {
  if (await currentUser()) redirect('/');
  // An installer copy nobody has signed up to yet starts on Setup (bug #34).
  if (await needsSetup(await getDb())) redirect('/setup');
  const name = appName();
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="card w-full max-w-sm p-6 sm:p-8">
        <div className="mb-6 flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-xl bg-accent font-extrabold text-accent-ink">{(name.match(/[\p{L}\p{N}]/u)?.[0] ?? 'T').toUpperCase()}</span>
          <span className="truncate text-xl font-bold tracking-tight">{name}</span>
        </div>
        <h1 className="text-lg font-semibold">Sign in</h1>
        <p className="mb-6 mt-1 text-sm text-muted">Only people on your household list can open this app.</p>
        <LoginForm
          google={googleLoginEnabled()}
          password={passwordLoginEnabled()}
          demoHint={process.env.NODE_ENV !== 'production'}
        />
      </div>
    </main>
  );
}
