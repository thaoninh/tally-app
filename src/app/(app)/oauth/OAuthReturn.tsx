'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { usePlaidLink } from 'react-plaid-link';
import { finishLink, finishReconnect, reportLinkExit } from '@/app/actions';
import { describeExit } from '@/lib/plaid-exit';
import { LINK_STORAGE_KEY } from '@/components/ConnectButton';
import { buttonClass, Card } from '@/components/ui';

type Saved = { token: string; kind: 'banking' | 'investments'; itemId?: number };

function readSaved(): Saved | null {
  try {
    const raw = localStorage.getItem(LINK_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}

/** Plaid sends you here after you sign in on your bank's own site (Chase, for example). */
export function OAuthReturn() {
  const router = useRouter();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [status, setStatus] = useState('Finishing your connection…');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const found = readSaved();
    if (!found) {
      setFailed(true);
      setStatus('This connection was started on another device or browser. Start it again from Accounts.');
    }
    setSaved(found);
  }, []);

  const onSuccess = useCallback(
    async (publicToken: string | null) => {
      if (!saved) return;
      setStatus('Saving your accounts. The first load can take a minute…');
      const result = saved.itemId
        ? await finishReconnect(saved.itemId)
        : await finishLink(publicToken ?? '', saved.kind);
      try {
        localStorage.removeItem(LINK_STORAGE_KEY);
      } catch {}
      if (result.ok) router.replace('/accounts');
      else {
        setFailed(true);
        setStatus(result.error);
      }
    },
    [saved, router],
  );

  const { open, ready } = usePlaidLink({
    token: saved?.token ?? null,
    receivedRedirectUri: typeof window === 'undefined' ? undefined : window.location.href,
    onSuccess,
    onExit: (error, metadata) => {
      setFailed(true);
      if (error) {
        void reportLinkExit({
          errorCode: error.error_code ?? null,
          errorType: error.error_type ?? null,
          message: error.display_message || error.error_message || null,
          institution: metadata?.institution?.name ?? null,
          status: metadata?.status ?? null,
          requestId: metadata?.request_id ?? null,
          linkSessionId: metadata?.link_session_id ?? null,
        });
      }
      setStatus(describeExit(error, metadata) ?? 'The connection was not finished.');
    },
  });

  useEffect(() => {
    if (saved && ready) open();
  }, [saved, ready, open]);

  return (
    <div className="mx-auto max-w-md">
      <Card>
        <p className="py-4 text-center text-sm" role="status">
          {status}
        </p>
        {failed && (
          <div className="text-center">
            <Link href="/accounts" className={buttonClass.secondary}>
              Back to Accounts
            </Link>
          </div>
        )}
      </Card>
    </div>
  );
}
