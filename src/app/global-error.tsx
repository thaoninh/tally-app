'use client';

import './globals.css';

/** When even the app's frame fails: a plain page with Try again and Home (it replaces the root layout). */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  return (
    <html lang="en">
      <body className="min-h-dvh bg-bg font-sans text-ink antialiased">
        <title>Something went wrong</title>
        <main className="grid min-h-dvh place-items-center px-4">
          <div className="card w-full max-w-sm p-6 sm:p-8" role="alert">
            <h1 className="text-lg font-semibold">This page didn’t load</h1>
            <p className="mb-6 mt-1 text-sm text-muted">Something went wrong while getting it ready. Nothing was changed.</p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => retry()}
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink"
              >
                Try again
              </button>
              {/* A full page load, since the app's own navigation is what failed. */}
              <a href="/" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line px-4 text-sm font-medium">
                Go to Home
              </a>
            </div>
            {digest && <p className="mt-4 text-[11px] text-muted">Reference {digest}</p>}
          </div>
        </main>
      </body>
    </html>
  );
}
