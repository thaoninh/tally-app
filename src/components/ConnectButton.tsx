'use client';

import { offline } from '@/lib/friendly-error';
import { Landmark, LineChart, Loader2, LogIn, Plus, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useTransition } from 'react';
import { usePlaidLink } from 'react-plaid-link';
import { createLinkToken, finishLink, finishReconnect, reportLinkExit } from '@/app/actions';
import type { ConnectionConfirm } from '@/lib/connection-actions';
import { describeExit, plainLinkError } from '@/lib/plaid-exit';
import { ConfirmDialog } from './ConfirmDialog';
import { buttonClass, iconButtonClass } from './ui';

type Kind = 'banking' | 'investments';

/** Icons by name, since a server page can't pass a component to this client one. */
const ICONS = { refresh: RefreshCw, signIn: LogIn };

export const LINK_STORAGE_KEY = 'tally-plaid-link';

function Launcher({
  token,
  kind,
  itemId,
  onDone,
}: {
  token: string;
  kind: Kind;
  itemId?: number;
  onDone: (message: string | null) => void;
}) {
  const onSuccess = useCallback(
    async (publicToken: string | null) => {
      if (!itemId && !publicToken) return onDone('Plaid did not finish the connection. Try again.');
      const result = itemId ? await finishReconnect(itemId) : await finishLink(publicToken!, kind);
      onDone(result.ok ? result.data : result.error);
    },
    [itemId, kind, onDone],
  );
  const { open, ready } = usePlaidLink({
    token,
    onSuccess,
    onExit: (error, metadata) => {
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
      const exit = describeExit(error, metadata);
      onDone(exit && plainLinkError(exit));
    },
  });
  useEffect(() => {
    if (ready) open();
  }, [ready, open]);
  return null;
}

/** Opens Plaid so you can sign in to your bank or brokerage on its own page. */
export function ConnectButton({
  kind,
  itemId,
  label,
  variant = 'primary',
  confirm,
  icon,
  name,
  showLabel = false,
}: {
  kind: Kind;
  itemId?: number;
  label?: string;
  variant?: 'primary' | 'secondary';
  /** Ask first in a confirm window before opening Plaid. */
  confirm?: ConnectionConfirm;
  /** Show this icon; the label is hidden on phones (icon-only button) and shown from `sm` up. */
  icon?: keyof typeof ICONS;
  /** Bank name, for screen readers when the button is icon-only. */
  name?: string;
  /** Show the label next to the icon on phones too (Reconnect, so it isn't an unexplained icon). */
  showLabel?: boolean;
}) {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);
  const Icon = itemId ? Plus : kind === 'investments' ? LineChart : Landmark;
  const text =
    label ?? (itemId ? 'Reconnect' : kind === 'investments' ? 'Investment or retirement' : 'Bank or credit card');

  const done = useCallback(
    (result: string | null) => {
      setToken(null);
      if (result) setMessage(result);
      router.refresh();
    },
    [router],
  );

  const busy = pending || token !== null;
  const ButtonIcon = icon ? ICONS[icon] : Icon;
  const open = () =>
    start(async () => {
      setMessage(null);
      const result = await createLinkToken(kind, itemId).catch(offline);
      if (result.ok) {
        // Remembered for the return page, in case the bank's sign-in replaces this page.
        try {
          localStorage.setItem(LINK_STORAGE_KEY, JSON.stringify({ token: result.data, kind, itemId }));
        } catch {}
        setToken(result.data);
      } else setMessage(plainLinkError(result.error));
    });

  return (
    // Icon buttons sit in a row with other buttons: `contents` lets a message wrap below that whole row.
    <div className={icon ? 'contents' : 'flex flex-col gap-1'}>
      <button
        type="button"
        disabled={busy}
        aria-label={icon ? (name ? `${text}: ${name}` : text) : undefined}
        title={icon ? text : undefined}
        className={!icon ? buttonClass[variant] : showLabel ? `${buttonClass[variant]} min-h-11` : iconButtonClass[variant]}
        onClick={() => (confirm ? setAsking(true) : open())}
      >
        {icon ? (
          <>
            {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ButtonIcon className="size-5" aria-hidden />}
            <span className={showLabel ? undefined : 'hidden sm:inline'}>{busy ? 'Opening Plaid…' : text}</span>
          </>
        ) : (
          <>
            {!itemId && <Icon className="size-4" aria-hidden />}
            {busy ? 'Opening Plaid…' : text}
          </>
        )}
      </button>
      {confirm && (
        <ConfirmDialog
          open={asking}
          title={confirm.title}
          confirmLabel={confirm.confirmLabel}
          danger={confirm.danger}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            open();
          }}
        >
          {confirm.body.map((line) => (
            <p key={line} className="mt-2 first:mt-0">
              {line}
            </p>
          ))}
        </ConfirmDialog>
      )}
      {token && <Launcher token={token} kind={kind} itemId={itemId} onDone={done} />}
      {message && (
        <p className={icon ? 'order-last basis-full text-xs text-muted' : 'text-xs text-muted'} role="status">
          {message}
        </p>
      )}
    </div>
  );
}
