'use client';

import type { LucideIcon } from 'lucide-react';
import { useLinkStatus } from 'next/link';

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

/** The whole-page loading screen (app/(app)/loading.tsx): shown while the next page is fetched. */
export function PageLoading() {
  return (
    <div className="grid min-h-[50dvh] place-items-center" aria-busy="true">
      <div className="flex flex-col items-center gap-3 text-accent">
        <Spinner className="size-10" label="Loading" />
        <span className="text-sm text-muted">Loading…</span>
      </div>
    </div>
  );
}
