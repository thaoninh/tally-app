'use client';

import { ExternalLink, Fingerprint } from 'lucide-react';
import { useEffect, useState, useTransition } from 'react';
import { buttonClass } from '@/components/ui';
import { authClient as auth } from '@/lib/auth-client';
import { forgotPasswordHelp, isInAppBrowser, loginHeading, PASSKEY_NOTE, passkeyUsedHere, primaryLogin, rememberPasskeyHere, type LoginMethod } from '@/lib/login';

const field = 'w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm';

export function LoginForm({ google, password, demoHint, appName }: { google: boolean; password: boolean; demoHint: boolean; appName: string }) {
  const [email, setEmail] = useState('');
  const [secret, setSecret] = useState('');
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Most browsers can use passkeys, so the button is there from the first paint (no jump when the page
  // wakes up); it goes away where they can't.
  const [canPasskey, setCanPasskey] = useState(true);
  const [passkeyHere, setPasskeyHere] = useState(false);
  const [inApp, setInApp] = useState(false);
  // Which button is primary depends on this device, so until the page knows, none is: two solid
  // buttons never show at once.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Passkeys need WebAuthn, which in-app browsers (Instagram, Gmail…) don't really offer even when
    // the object exists; there the page says to open it in Safari or Chrome instead.
    const embedded = isInAppBrowser(navigator.userAgent);
    setInApp(embedded);
    setCanPasskey(Boolean(window.PublicKeyCredential) && !embedded);
    setPasskeyHere(passkeyUsedHere());
    setReady(true);
  }, []);

  const primary = ready ? primaryLogin({ passkey: canPasskey, passkeyHere, google, password }, mode) : null;
  const look = (method: LoginMethod) => `${primary === method ? buttonClass.primary : buttonClass.secondary} w-full py-3`;
  const heading = loginHeading(mode);

  const passkeySignIn = () => {
    setError(null);
    start(async () => {
      const result = await auth.signIn.passkey();
      if (result?.error) {
        const cancelled = /cancel|abort|not allowed/i.test(result.error.message ?? '');
        if (!cancelled) {
          rememberPasskeyHere(false);
          setPasskeyHere(false);
        }
        setError(
          cancelled
            ? null
            : `Face ID or fingerprint did not work here. Sign in with ${google ? 'Google' : 'your email and password'}, then set it up in Settings on this device.`,
        );
      } else {
        rememberPasskeyHere(true);
        window.location.href = '/';
      }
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
    <div>
      <h1 className="text-lg font-semibold">{heading.title}</h1>
      <p className="mb-6 mt-1 text-sm text-muted">{heading.subtitle}</p>
      <div className="space-y-4">
        {inApp && (
          <div className="rounded-xl bg-warn-soft p-3 text-sm text-warn" role="note">
            <p className="flex items-center gap-1.5 font-semibold">
              <ExternalLink className="size-4 shrink-0" aria-hidden /> Open this page in Safari or Chrome
            </p>
            <p className="mt-1">
              This app&apos;s built-in browser can&apos;t use Face ID, fingerprint{google ? ' or Google sign-in' : ''}. Use its menu
              (⋯ or the share button) → “Open in browser”{password ? ', or sign in with your email and password below' : ''}.
            </p>
          </div>
        )}
        {mode === 'in' && canPasskey && (
          <div>
            <button type="button" className={look('passkey')} disabled={pending} onClick={passkeySignIn} aria-describedby={passkeyHere ? undefined : 'passkey-note'}>
              <Fingerprint className="size-5" aria-hidden />
              Sign in with Face ID or fingerprint
            </button>
            {!passkeyHere && (
              <p id="passkey-note" className="mt-1 text-center text-xs text-muted">
                {PASSKEY_NOTE}
              </p>
            )}
          </div>
        )}
        {mode === 'in' && canPasskey && (google || password) && <Divider />}
        {google && (
          <button
            type="button"
            className={look('google')}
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
        {google && password && <Divider text={mode === 'in' ? 'or with email' : 'or with an email and password'} />}
        {password && (
          <form onSubmit={submit} className="space-y-3">
            <div>
              <label htmlFor="login-email" className="mb-1 block text-sm font-medium">Email</label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete={mode === 'in' ? 'username' : 'email'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={field}
              />
            </div>
            <div>
              <label htmlFor="login-password" className="mb-1 block text-sm font-medium">
                {mode === 'in' ? 'Password' : 'Choose a password'}
              </label>
              <input
                id="login-password"
                type="password"
                required
                minLength={10}
                autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
                aria-describedby={mode === 'up' ? 'login-password-hint' : undefined}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                className={field}
              />
              {mode === 'up' && <p id="login-password-hint" className="mt-1 text-xs text-muted">At least 10 characters.</p>}
            </div>
            <button className={look('password')} disabled={pending}>
              {pending ? 'One moment…' : mode === 'in' ? 'Sign in with email' : 'Create account'}
            </button>
            {mode === 'in' && <p className="text-xs text-muted">{forgotPasswordHelp(appName, { passkey: canPasskey && passkeyHere, google })}</p>}
            <button
              type="button"
              className="min-h-11 w-full text-center text-sm font-medium text-accent hover:underline"
              onClick={() => {
                setError(null);
                setMode(mode === 'in' ? 'up' : 'in');
              }}
            >
              {mode === 'in' ? 'First time here? Create your account' : 'Already have an account? Sign in'}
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
    </div>
  );
}

function Divider({ text = 'or' }: { text?: string }) {
  return (
    <div className="flex items-center gap-3 text-xs text-muted" role="separator">
      <span className="h-px flex-1 bg-line" aria-hidden />
      {text}
      <span className="h-px flex-1 bg-line" aria-hidden />
    </div>
  );
}
