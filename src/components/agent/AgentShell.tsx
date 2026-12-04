'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import type { FeatureKey } from '@/lib/features';
import { FeaturesProvider } from '../Features';
import { AgentMenu } from './AgentMenu';
import { TallyFace } from './TallyFace';

/**
 * The frame around every page when the Tally agent is on (bug #35). Home is the chat, which draws its
 * own header. Any other page (opened from an answer or the menu) gets a slim header and a "Back to
 * Tally" button instead of the sidebar and bottom bar.
 */
export function AgentShell({ children, unread, features, appName = 'Tally' }: { children: ReactNode; unread: number; features: FeatureKey[]; appName?: string }) {
  const path = usePathname();
  if (path === '/') return <FeaturesProvider enabled={features}>{children}</FeaturesProvider>;
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-2 sm:px-6">
          <Link href="/" className="flex min-h-11 items-center gap-2 rounded-xl pr-2 font-semibold hover:text-accent">
            <ArrowLeft className="size-4" aria-hidden />
            <TallyFace state="idle" size={28} decorative />
            {appName}
          </Link>
          <span className="flex-1" />
          <AgentMenu features={features} unread={unread} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-5 sm:px-6 md:pt-8">
        <FeaturesProvider enabled={features}>{children}</FeaturesProvider>
      </main>
      <Link
        href="/"
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-30 flex min-h-11 -translate-x-1/2 items-center gap-2 rounded-full bg-accent py-2 pl-2 pr-4 text-sm font-semibold text-accent-ink shadow-lg transition hover:opacity-90"
      >
        <span className="grid size-7 place-items-center rounded-full bg-accent-ink/20">
          <ArrowLeft className="size-4" aria-hidden />
        </span>
        Back to {appName}
      </Link>
    </div>
  );
}
