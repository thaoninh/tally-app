'use client';

import { X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { dismissProblems, undoDismissProblems } from '@/app/actions-accounts';
import { useAction, useToast } from './Feedback';
import { buttonClass } from './ui';

export type ProblemItem = { id: number; when: string; area: string; text: string; technical: string | null };

/**
 * Settings → Recent problems, each with Dismiss, plus Dismiss all, both with Undo (QA 2026-12-18
 * B8). Dismissed problems are kept, only no longer listed.
 */
export function RecentProblems({ items }: { items: ProblemItem[] }) {
  const router = useRouter();
  const act = useAction();
  const toast = useToast();
  const [pending, start] = useTransition();

  const dismiss = (ids: number[] | 'all') =>
    start(async () => {
      const done = await act(() => dismissProblems(ids));
      if (!done.ok) return;
      router.refresh();
      const { count, at } = done.data;
      if (count === 0) return;
      toast.success(count === 1 ? 'Problem dismissed' : `${count} problems dismissed`, {
        label: 'Undo',
        run: () =>
          start(async () => {
            const undone = await act(() => undoDismissProblems(at));
            if (undone.ok) router.refresh();
          }),
      });
    });

  if (items.length === 0) return <p className="text-sm text-muted">No problems recorded.</p>;
  return (
    <div>
      <div className="mb-1 flex justify-end">
        <button type="button" className={`${buttonClass.ghost} min-h-11`} disabled={pending} onClick={() => dismiss('all')}>
          Dismiss all
        </button>
      </div>
      <ul className="divide-y divide-line text-sm">
        {items.map((p) => (
          <li key={p.id} className="flex items-start gap-2 py-2">
            <span className="min-w-0 flex-1">
              <span className="text-xs text-muted">
                {p.when} · {p.area}
              </span>
              <span className="block">{p.text}</span>
              {p.technical && (
                <details className="mt-1 text-xs text-muted">
                  <summary className="cursor-pointer">Details</summary>
                  <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-surface-2 p-2">{p.technical}</pre>
                </details>
              )}
            </span>
            <button
              type="button"
              aria-label={`Dismiss: ${p.text}`}
              title="Dismiss"
              disabled={pending}
              onClick={() => dismiss([p.id])}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted transition hover:bg-surface-2 hover:text-ink disabled:opacity-50"
            >
              <X className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
