'use client';

import { Bell, BellOff } from 'lucide-react';
import { useEffect, useState, useTransition } from 'react';
import {
  disableNotifications,
  enableNotifications,
  saveAlertPreferences,
  sendTestNotification,
  sendWeekAheadNow,
} from '@/app/actions';
import { deviceLabel } from '@/lib/auth-client';
import { buttonClass } from './ui';

type Prefs = { largeChargeCents: number | null; review: boolean; connections: boolean; newTransactions: boolean; weekAhead: boolean };
type State = 'checking' | 'unsupported' | 'needs-install' | 'blocked' | 'off' | 'on';

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isInstalled = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function NotificationSettings({ publicKey, prefs }: { publicKey: string | null; prefs: Prefs }) {
  const [state, setState] = useState<State>('checking');
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, start] = useTransition();
  const [large, setLarge] = useState(prefs.largeChargeCents === null ? '' : String(prefs.largeChargeCents / 100));
  const [largeOn, setLargeOn] = useState(prefs.largeChargeCents !== null);
  const [review, setReview] = useState(prefs.review);
  const [connections, setConnections] = useState(prefs.connections);
  const [newTransactions, setNewTransactions] = useState(prefs.newTransactions);
  const [weekAhead, setWeekAhead] = useState(prefs.weekAhead);

  useEffect(() => {
    (async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        setState(isIos() && !isInstalled() ? 'needs-install' : 'unsupported');
        return;
      }
      if (Notification.permission === 'denied') return setState('blocked');
      const registration = await navigator.serviceWorker.register('/sw.js');
      const existing = await registration.pushManager.getSubscription();
      setState(existing && Notification.permission === 'granted' ? 'on' : 'off');
    })();
  }, []);

  const turnOn = () =>
    start(async () => {
      setNote(null);
      if (!publicKey) return setNote({ text: 'Notifications are not set up on the server yet.', error: true });
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState(permission === 'denied' ? 'blocked' : 'off');
        return;
      }
      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      const result = await enableNotifications(subscription.toJSON(), deviceLabel());
      if (!result.ok) return setNote({ text: result.error, error: true });
      setState('on');
      const test = await sendTestNotification();
      setNote({ text: test.ok ? 'On. A test notification is on its way.' : test.error, error: !test.ok });
    });

  const turnOff = () =>
    start(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await disableNotifications(subscription.endpoint);
        await subscription.unsubscribe();
      }
      setState('off');
      setNote({ text: 'Off on this device.', error: false });
    });

  const savePrefs = () =>
    start(async () => {
      const dollars = Number(large.replace(/[$,\s]/g, ''));
      if (largeOn && !(dollars >= 1)) return setNote({ text: 'Enter an amount of at least $1.', error: true });
      const result = await saveAlertPreferences({
        largeChargeDollars: largeOn ? dollars : null,
        review,
        connections,
        newTransactions,
        weekAhead,
      });
      setNote(result.ok ? { text: 'Saved.', error: false } : { text: result.error, error: true });
    });

  return (
    <div className="space-y-4">
      <div>
        {state === 'on' && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-medium text-accent">
              <Bell className="size-4" aria-hidden /> On for this device
            </span>
            <button type="button" className={buttonClass.ghost} disabled={pending} onClick={() => start(async () => {
              const r = await sendTestNotification();
              setNote(r.ok ? { text: 'Test sent.', error: false } : { text: r.error, error: true });
            })}>
              Send a test
            </button>
            <button type="button" className={buttonClass.ghost} disabled={pending} onClick={turnOff}>
              <BellOff className="size-4" aria-hidden /> Turn off
            </button>
          </div>
        )}
        {state === 'off' && (
          <button type="button" className={buttonClass.primary} disabled={pending} onClick={turnOn}>
            <Bell className="size-4" aria-hidden /> {pending ? 'Turning on…' : 'Turn on for this device'}
          </button>
        )}
        {state === 'needs-install' && (
          <p className="text-sm text-muted">
            On iPhone, notifications work once Tally is on your Home Screen: in Safari tap Share, then
            “Add to Home Screen”, open Tally from that icon and come back here.
          </p>
        )}
        {state === 'blocked' && (
          <p className="text-sm text-warn">
            Notifications are blocked for Tally in this browser. Allow them in the browser or phone settings
            for this site, then reload.
          </p>
        )}
        {state === 'unsupported' && <p className="text-sm text-muted">This browser can&apos;t show notifications.</p>}
        {state === 'checking' && <p className="text-sm text-muted">Checking this device…</p>}
      </div>

      <fieldset className="space-y-3 rounded-xl bg-surface-2 p-4">
        <legend className="sr-only">What to notify you about</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={newTransactions} onChange={(e) => setNewTransactions(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          Every new transaction Tally finds
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={weekAhead} onChange={(e) => setWeekAhead(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          Sunday morning: transactions expected this week
        </label>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <input type="checkbox" checked={largeOn} onChange={(e) => setLargeOn(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          A charge of
          <span className="relative">
            <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted">$</span>
            <input
              inputMode="decimal"
              value={large}
              disabled={!largeOn}
              onChange={(e) => setLarge(e.target.value)}
              aria-label="Large charge amount in dollars"
              className="w-24 rounded-lg border border-line bg-surface py-1 pl-5 pr-2 text-base disabled:opacity-50 sm:text-sm"
            />
          </span>
          or more
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          New transactions that need a category
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={connections} onChange={(e) => setConnections(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          A bank that needs you to sign in again
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass.secondary} disabled={pending} onClick={savePrefs}>
            Save choices
          </button>
          <button
            type="button"
            className={buttonClass.ghost}
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await sendWeekAheadNow();
                setNote(r.ok ? { text: 'Sent. It is also in Notifications.', error: false } : { text: r.error, error: true });
              })
            }
          >
            Send this week&apos;s preview now
          </button>
        </div>
      </fieldset>
      {note && (
        <p className={`text-sm ${note.error ? 'text-neg' : 'text-accent'}`} role="status">
          {note.text}
        </p>
      )}
    </div>
  );
}
