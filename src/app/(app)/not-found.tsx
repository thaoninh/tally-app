import { Compass, Home } from 'lucide-react';
import Link from 'next/link';
import { buttonClass, PageHeader } from '@/components/ui';

export const metadata = { title: 'Page not found' };

/** A page or item that doesn't exist, shown inside the app's menus so it's never a dead end. */
export default function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" subtitle="That page doesn’t exist, or what it showed was removed." />
      <section className="card flex flex-col items-start gap-4 p-5 sm:p-6">
        <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent">
          <Compass className="size-5" aria-hidden />
        </span>
        <p className="text-sm text-muted">Check the address, or pick where to go next. The menu has every page.</p>
        <div className="flex flex-wrap gap-2">
          <Link href="/" className={`${buttonClass.primary} min-h-11`}>
            <Home className="size-4" aria-hidden /> Home
          </Link>
          <Link href="/transactions" className={`${buttonClass.secondary} min-h-11`}>
            Transactions
          </Link>
          <Link href="/cash-flow" className={`${buttonClass.secondary} min-h-11`}>
            Cash flow
          </Link>
        </div>
      </section>
    </>
  );
}
