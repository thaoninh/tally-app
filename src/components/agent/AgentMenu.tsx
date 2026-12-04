'use client';

import { Bell, Bug, Menu, Settings, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { FeatureKey } from '@/lib/features';
import { isActivePath } from '@/lib/nav';
import { NAV } from '../Shell';

/**
 * In agent mode the pages are one tap away in this menu (bug #35), so you can always get to a page,
 * or to Settings to turn the agent off.
 */
export function AgentMenu({ features, unread }: { features: readonly FeatureKey[]; unread: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const path = usePathname();
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
  }, [open]);
  // Close after going to a page.
  useEffect(() => setOpen(false), [path]);
  const nav = NAV.filter((n) => !('feature' in n) || features.includes(n.feature));
  const extra = [
    { href: '/notifications', label: unread > 0 ? `Notifications (${unread})` : 'Notifications', icon: Bell, color: 'var(--color-accent)' },
    { href: '/settings', label: 'Settings', icon: Settings, color: 'var(--color-accent)' },
    ...(features.includes('bugReports') ? [{ href: '/bugs', label: 'Bug reports', icon: Bug, color: 'var(--color-accent)' }] : []),
  ];
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={unread > 0 ? `All pages and Settings, ${unread} unread notifications` : 'All pages and Settings'}
        title="All pages and Settings"
        className="relative grid size-11 place-items-center rounded-xl bg-surface-2 text-ink transition hover:bg-line"
      >
        <Menu className="size-5" aria-hidden />
        {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2.5 rounded-full bg-accent ring-2 ring-surface-2" />}
      </button>
      {open && (
        <dialog
          ref={ref}
          onClose={() => setOpen(false)}
          onClick={(e) => e.target === ref.current && setOpen(false)}
          aria-label="All pages"
          className="sheet m-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-y-auto rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-md sm:rounded-3xl"
        >
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 className="text-lg font-semibold">All pages</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="grid size-11 place-items-center rounded-xl text-muted hover:bg-surface-2">
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <nav aria-label="All pages" className="pb-safe-pad grid grid-cols-2 gap-2 p-4">
            {[...nav, ...extra].map(({ href, label, icon: Icon, color }) => (
              <Link
                key={href}
                href={href}
                aria-current={isActivePath(path, href) && href !== '/' ? 'page' : undefined}
                className="flex min-h-12 items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-sm font-medium hover:bg-surface-2 aria-[current=page]:border-accent"
              >
                <Icon className="size-5 shrink-0" style={{ color }} aria-hidden />
                {href === '/' ? 'Chat with Tally' : label}
              </Link>
            ))}
          </nav>
        </dialog>
      )}
    </>
  );
}
