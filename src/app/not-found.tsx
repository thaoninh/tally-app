import { Home } from 'lucide-react';
import Link from 'next/link';
import { buttonClass } from '@/components/ui';

export const metadata = { title: 'Page not found' };

/** Outside the signed-in pages (the app's own 404 lives in (app)/not-found.tsx, with the menus). */
export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4 text-ink">
      <div className="card w-full max-w-sm p-6 sm:p-8">
        <h1 className="text-lg font-semibold">Page not found</h1>
        <p className="mb-6 mt-1 text-sm text-muted">That page doesn’t exist, or what it showed was removed.</p>
        <Link href="/" className={`${buttonClass.primary} min-h-11 w-full`}>
          <Home className="size-4" aria-hidden /> Go to Home
        </Link>
      </div>
    </main>
  );
}
