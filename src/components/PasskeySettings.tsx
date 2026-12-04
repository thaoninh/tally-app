'use client';

import { Fingerprint, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, useTransition } from 'react';
import { authClient, deviceCanUsePasskeys, deviceLabel } from '@/lib/auth-client';
import { needsRecentSignIn, PASSKEY_SETUP_RETURN } from '@/lib/passkey';
import { buttonClass } from './ui';

type Key = { id: string; name?: string | null; createdAt?: string | Date | null };

const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });

/** Lists this person's Face ID / fingerprint keys and adds one for the current device. */
export function PasskeySettings({ google, justConfirmed }: { google: boolean; justConfirmed: boolean }) {
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(
    justConfirmed ? { text: 'Thanks, that’s you. Now tap “Set up on this device”.', error: false } : null,
  );
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();

  const load = useCallback(async () => {
    const result = await authClient.passkey.listUserPasskeys();
    setKeys((result.data as Key[] | null) ?? []);
  }, []);

  useEffect(() => {
    void load();
    void deviceCanUsePasskeys().then(setSupported);
  }, [load]);

  const add = () =>
    start(async () => {
      setNote(null);
      setConfirm(false);
      const result = await authClient.passkey.addPasskey({ name: deviceLabel() });
      if (needsRecentSignIn(result?.error)) {
        // Tally keeps you signed in for 30 days, but adding a key needs a sign-in from today.
        setConfirm(true);
        return;
      }
      if (result?.error) {
        const cancelled = /cancel|abort|not allowed/i.test(result.error.message ?? '');
        setNote({ text: cancelled ? 'Cancelled.' : (result.error.message ?? 'Could not set it up.'), error: !cancelled });
        return;
      }
      setNote({ text: 'Done. Next time, tap “Sign in with Face ID or fingerprint”.', error: false });
      await load();
    });

  const remove = (key: Key) =>
    start(async () => {
      await authClient.passkey.deletePasskey({ id: key.id });
      await load();
    });

  return (
    <div>
      {keys && keys.length > 0 && (
        <ul className="mb-3 divide-y divide-line">
          {keys.map((key) => (
            <li key={key.id} className="flex items-center gap-3 py-2 text-sm">
              <Fingerprint className="size-4 text-accent" aria-hidden />
              <span className="flex-1">
                {key.name || 'Passkey'}
                {key.createdAt && <span className="text-muted"> · added {dateFormat.format(new Date(key.createdAt))}</span>}
              </span>
              <button
                type="button"
                aria-label={`Remove ${key.name || 'passkey'}`}
                disabled={pending}
                className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-neg"
                onClick={() => remove(key)}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {supported === false ? (
        <p className="text-sm text-muted">
          This browser can&apos;t use Face ID or a fingerprint. Try it on your phone, or in Safari or Chrome on a
          computer with Touch ID or Windows Hello.
        </p>
      ) : (
        <button type="button" className={buttonClass.primary} disabled={pending || supported === null} onClick={add}>
          <Fingerprint className="size-4" aria-hidden />
          {pending ? 'Waiting…' : 'Set up on this device'}
        </button>
      )}
      {confirm && (
        <div className="mt-3 rounded-lg bg-surface-2 p-3 text-sm" role="status">
          {google ? (
            <>
              <p className="mb-2">For safety, confirm it&apos;s you with Google first. You&apos;ll come right back here.</p>
              <button
                type="button"
                className={buttonClass.secondary}
                onClick={() => authClient.signIn.social({ provider: 'google', callbackURL: PASSKEY_SETUP_RETURN })}
              >
                Confirm with Google
              </button>
            </>
          ) : (
            <p>For safety, sign out and sign in again, then set it up here.</p>
          )}
        </div>
      )}
      {note && (
        <p className={`mt-2 text-sm ${note.error ? 'text-neg' : 'text-accent'}`} role="status">
          {note.text}
        </p>
      )}
    </div>
  );
}
