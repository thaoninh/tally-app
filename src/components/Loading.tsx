'use client';

import type { LucideIcon } from 'lucide-react';
import { useLinkStatus } from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { opensAppPage } from '@/lib/nav-progress';

/** A spinning circle in the current text color. */
export function Spinner({ className = 'size-5', label }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={`animate-spin ${className}`}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * A menu link's icon that turns into a spinner from the tap until the new page starts showing, so a
 * slow page never looks like the tap didn't work. Must sit inside a next/link <Link>.
 */
export function NavIcon({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  const { pending } = useLinkStatus();
  return pending ? <Spinner className={className} /> : <Icon className={className} aria-hidden />;
}

const bar = 'block animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none';

/**
 * The whole-page loading screen, shown only while the app first opens (the Suspense around every page
 * in app/(app)/layout.tsx); moving between pages keeps the page on screen and shows NavProgress. A
 * grey outline of a page (title, a summary card, a list) so it's clear what's coming and where, rather
 * than a blank screen with a spinner.
 */
export function PageLoading() {
  return (
    <div aria-busy="true">
      <p role="status" className="mb-4 flex items-center gap-2 text-sm text-muted">
        <Spinner className="size-4 text-accent" />
        Loading…
      </p>
      <div aria-hidden>
        <span className={`${bar} mb-2 h-7 w-48`} />
        <span className={`${bar} mb-6 h-4 w-64 max-w-full`} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <span className={`${bar} h-48 rounded-2xl lg:col-span-3`} />
          <div className="card space-y-3 p-4 lg:col-span-2">
            <span className={`${bar} h-5 w-32`} />
            <div className="grid grid-cols-2 gap-3">
              <span className={`${bar} h-16`} />
              <span className={`${bar} h-16`} />
            </div>
            <span className={`${bar} h-4`} />
            <span className={`${bar} h-4 w-3/4`} />
          </div>
        </div>
        <div className="card mt-4 space-y-4 p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <span className={`${bar} size-9 shrink-0 rounded-full`} />
              <span className="flex-1 space-y-1.5">
                <span className={`${bar} h-4 w-1/2`} />
                <span className={`${bar} h-3 w-1/3`} />
              </span>
              <span className={`${bar} h-4 w-16`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const START = 'tally:navigate';

/**
 * Shows the top progress bar from code that navigates with router.push / replace (a range menu, a
 * row that opens a page), which the bar can't see the way it sees link taps. Call it just before.
 */
export function startNavProgress() {
  window.dispatchEvent(new Event(START));
}

/**
 * A thin bar across the top while the next page loads. A page already on screen stays there until the
 * next one is ready (QA 2026-12-18: the whole-page loading screen used to flash over it when only a
 * tab, range or account changed), so this is what says the tap worked. It starts on a tap on any link
 * to another page of the app (or `startNavProgress()`), waits 150 ms so quick pages don't flicker it,
 * and goes when the address changes, or after 10 s at most.
 */
export function NavProgress() {
  const path = usePathname();
  const search = useSearchParams().toString();
  const [active, setActive] = useState(false);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      if (opensAppPage({ href: link.href, target: link.target, download: link.hasAttribute('download') }, window.location.href, e)) setActive(true);
    };
    const onStart = () => setActive(true);
    const onStop = () => setActive(false);
    document.addEventListener('click', onClick);
    window.addEventListener(START, onStart);
    window.addEventListener('popstate', onStop);
    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener(START, onStart);
      window.removeEventListener('popstate', onStop);
    };
  }, []);

  // The new page is showing: done.
  useEffect(() => setActive(false), [path, search]);

  useEffect(() => {
    if (!active) return setShown(false);
    const show = window.setTimeout(() => setShown(true), 150);
    const giveUp = window.setTimeout(() => setActive(false), 10_000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(giveUp);
    };
  }, [active]);

  if (!shown) return null;
  return (
    <div data-nav-progress role="progressbar" aria-label="Loading the page" className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-0.5 overflow-hidden">
      <div className="nav-progress h-full bg-accent" />
    </div>
  );
}
