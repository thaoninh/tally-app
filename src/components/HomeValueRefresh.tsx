'use client';

import { offline } from '@/lib/friendly-error';
import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { refreshHomeEstimate } from '@/app/actions';
import { buttonClass } from './ui';

export function HomeValueRefresh({ homeAccountId }: { homeAccountId: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={buttonClass.ghost}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await refreshHomeEstimate(homeAccountId).catch(offline);
            setNote(result.ok ? { text: result.data, error: false } : { text: result.error, error: true });
            router.refresh();
          })
        }
      >
        <RefreshCw className={`size-4 ${pending ? 'animate-spin' : ''}`} aria-hidden /> Refresh estimate
      </button>
      {note && <span className={`text-xs ${note.error ? 'text-neg' : 'text-accent'}`}>{note.text}</span>}
    </span>
  );
}
