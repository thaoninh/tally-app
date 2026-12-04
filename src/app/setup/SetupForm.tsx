'use client';

import { useEffect, useState, useTransition } from 'react';
import { buttonClass } from '@/components/ui';
import { authClient as auth } from '@/lib/auth-client';
import { saveSetup, unlockSetup } from '@/app/setup-actions';

const field =
  'w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm';

export function SetupForm({ unlocked: startUnlocked, defaultName }: { unlocked: boolean; defaultName: string }) {
  const [unlocked, setUnlocked] = useState(startUnlocked);
  const [key, setKey] = useState('');
  const [appName, setAppName] = useState(defaultName);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [household, setHousehold] = useState('');
  const [timeZone, setTimeZone] = useState('America/Los_Angeles');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles');
  }, []);

  const unlock = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    start(async () => {
      const result = await unlockSetup(key);
      if (result.ok) setUnlocked(true);
      else setError(result.error);
    });
  };

  const finish = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    start(async () => {
      const saved = await saveSetup({ appName, email, household, timeZone });
      if (!saved.ok) return setError(saved.error);
      const made = await auth.signUp.email({ email, password, name: name.trim() || email.split('@')[0]! });
      if (made.error) return setError(made.error.message ?? 'Could not create your account');
      window.location.href = '/getting-started';
    });
  };

  if (!unlocked) {
    return (
      <form onSubmit={unlock} className="space-y-3">
        <label className="block text-sm font-medium" htmlFor="setup-key">Setup key</label>
        <input
          id="setup-key"
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste the key from the install page"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          className={`${field} font-mono`}
        />
        <p className="text-xs text-muted">The same key you pasted into Vercel. It’s also in the file the install page saved.</p>
        <button className={`${buttonClass.primary} w-full py-3`} disabled={pending}>{pending ? 'Checking…' : 'Continue'}</button>
        {error && <p className="text-sm text-neg" role="alert">{error}</p>}
      </form>
    );
  }

  return (
    <form onSubmit={finish} className="space-y-4">
      <div>
        <label className="block text-sm font-medium" htmlFor="app-name">App name</label>
        <input id="app-name" maxLength={30} value={appName} onChange={(e) => setAppName(e.target.value)} className={field} />
      </div>
      <div>
        <label className="block text-sm font-medium" htmlFor="your-name">Your first name</label>
        <input id="your-name" required autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} className={field} />
      </div>
      <div>
        <label className="block text-sm font-medium" htmlFor="your-email">Your email</label>
        <input id="your-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
      </div>
      <div>
        <label className="block text-sm font-medium" htmlFor="your-password">Choose a password</label>
        <input
          id="your-password"
          type="password"
          required
          minLength={10}
          autoComplete="new-password"
          placeholder="10 or more characters"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={field}
        />
        <p className="mt-1 text-xs text-muted">You can add Face ID or fingerprint sign-in right after.</p>
      </div>
      <div>
        <label className="block text-sm font-medium" htmlFor="household">Others in your household (optional)</label>
        <textarea
          id="household"
          rows={2}
          placeholder="partner@example.com, one per line"
          value={household}
          onChange={(e) => setHousehold(e.target.value)}
          className={field}
        />
        <p className="mt-1 text-xs text-muted">Only these emails and yours can sign in. Each person makes their own password. You can change this later in Settings.</p>
      </div>
      <div>
        <label className="block text-sm font-medium" htmlFor="tz">Time zone</label>
        <input id="tz" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} className={field} />
        <p className="mt-1 text-xs text-muted">Filled in from this device. Used for “today” and the daily refresh.</p>
      </div>
      <button className={`${buttonClass.primary} w-full py-3`} disabled={pending}>{pending ? 'Setting up…' : 'Create my account'}</button>
      {error && <p className="text-sm text-neg" role="alert">{error}</p>}
    </form>
  );
}
