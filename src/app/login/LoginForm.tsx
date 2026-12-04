'use client';

import { Fingerprint } from 'lucide-react';
import { useEffect, useState, useTransition } from 'react';
import { buttonClass } from '@/components/ui';
import { authClient as auth } from '@/lib/auth-client';

export function LoginForm({ google, password, demoHint }: { google: boolean; password: boolean; demoHint: boolean }) {
  const [email, setEmail] = useState('');
  const [secret, setSecret] = useState('');
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [canPasskey, setCanPasskey] = useState(false);

  useEffect(() => {
    setCanPasskey(typeof window !== 'undefined' && Boolean(window.PublicKeyCredential));
  }, []);

  const passkeySignIn = () => {
    setError(null);
    start(async () => {
      const result = await auth.signIn.passkey();
      if (result?.error) {
        const cancelled = /cancel|abort|not allowed/i.test(result.error.message ?? '');
        setError(
          cancelled
            ? null
            : 'Face ID or fingerprint did not work here. Sign in with Google, then set it up in Settings on this device.',
        );
      } else window.location.href = '/';
    });
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    start(async () => {
      const result =
        mode === 'in'
          ? await auth.signIn.email({ email, password: secret })
          : await auth.signUp.email({ email, password: secret, name: email.split('@')[0] ?? email });
      if (result.error) setError(result.error.message ?? 'Could not sign in');
      else window.location.href = '/';
    });
  };

  return (
    <div className="space-y-4">
      {canPasskey && (
        <button type="button" className={`${buttonClass.primary} w-full py-3`} disabled={pending} onClick={passkeySignIn}>
          <Fingerprint className="size-5" aria-hidden />
          Sign in with Face ID or fingerprint
        </button>
      )}
      {canPasskey && (google || password) && <div className="text-center text-xs text-muted">or</div>}
      {google && (
        <button
          type="button"
          className={`${buttonClass.secondary} w-full py-3`}
          onClick={() => auth.signIn.social({ provider: 'google', callbackURL: '/' })}
        >
          <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
            <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.7v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z" />
            <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
            <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
            <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
          </svg>
          Continue with Google
        </button>
      )}
      {google && password && <div className="text-center text-xs text-muted">or</div>}
      {password && (
        <form onSubmit={submit} className="space-y-3">
          <input
            type="email"
            required
            autoComplete="email"
            placeholder="Email"
            aria-label="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm"
          />
          <input
            type="password"
            required
            minLength={10}
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            placeholder={mode === 'in' ? 'Password' : 'Choose a password (10+ characters)'}
            aria-label="Password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            className="w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm"
          />
          <button className={`${buttonClass.primary} w-full py-3`} disabled={pending}>
            {pending ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
          </button>
          <button
            type="button"
            className="w-full text-center text-sm text-muted hover:text-ink"
            onClick={() => setMode(mode === 'in' ? 'up' : 'in')}
          >
            {mode === 'in' ? 'First time? Create your account' : 'Already have an account? Sign in'}
          </button>
        </form>
      )}
      {!google && !password && (
        <p className="text-sm text-neg">No sign-in method is set up. Add Google keys or ALLOW_PASSWORD_LOGIN.</p>
      )}
      {error && <p className="text-sm text-neg" role="alert">{error}</p>}
      {demoHint && password && (
        <p className="text-xs text-muted">Local demo: run <code>pnpm seed</code>, then sign in as demo@tally.local with password tally-demo-1234.</p>
      )}
    </div>
  );
}
