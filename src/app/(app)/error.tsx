'use client';

import { Home, RotateCw, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';
import { buttonClass, PageHeader } from '@/components/ui';

/**
 * A page that failed to load, inside the app's menus, with Try again and Home. The real error stays in
 * the server log (Next only sends a reference, `digest`, to the browser in production).
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  return (
    <>
      <PageHeader title="This page didn’t load" subtitle="Something went wrong while getting it ready. Nothing was changed." />
      <section className="card flex flex-col items-start gap-4 p-5 sm:p-6" role="alert">
        <span className="grid size-11 place-items-center rounded-xl bg-rose-500/10 text-neg">
          <TriangleAlert className="size-5" aria-hidden />
        </span>
        <p className="text-sm text-muted">Try again in a moment. If it keeps happening, go Home and report what you tapped.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => retry()} className={`${buttonClass.primary} min-h-11`}>
            <RotateCw className="size-4" aria-hidden /> Try again
          </button>
          <Link href="/" className={`${buttonClass.secondary} min-h-11`}>
            <Home className="size-4" aria-hidden /> Home
          </Link>
        </div>
        {digest && <p className="text-[11px] text-muted">Reference {digest}</p>}
      </section>
    </>
  );
}
