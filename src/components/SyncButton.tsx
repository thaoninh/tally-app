'use client';

import { offline } from '@/lib/friendly-error';
import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { syncNow } from '@/app/actions';
import { buttonClass } from './ui';

export function SyncButton({ label = 'Refresh' }: { label?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-3">
      {message && (
        <span className="max-w-xs text-right text-xs text-muted" role="status">
          {message}
        </span>
      )}
      <button
        type="button"
        className={buttonClass.secondary}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await syncNow().catch(offline);
            setMessage(result.ok ? result.data : result.error);
            router.refresh();
          })
        }
      >
        <RefreshCw className={`size-4 ${pending ? 'animate-spin' : ''}`} aria-hidden />
        {pending ? 'Refreshing…' : label}
      </button>
    </div>
  );
}
