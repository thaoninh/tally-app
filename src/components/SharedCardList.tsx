'use client';

import { offline } from '@/lib/friendly-error';
import { Loader2, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { refreshSharedCardList } from '@/app/actions';
import { buttonClass } from '@/components/ui';

/** "Get the latest" for the shared card list, instead of waiting for the daily refresh. */
export function SharedListRefresh() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const go = () =>
    start(async () => {
      const result = await refreshSharedCardList().catch(offline);
      setMessage(result.ok ? { text: result.data, bad: false } : { text: result.error, bad: true });
      router.refresh();
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={go} disabled={pending} className={buttonClass.secondary}>
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
        Get the latest
      </button>
      {message && <span className={`text-xs ${message.bad ? 'text-neg' : 'text-muted'}`}>{message.text}</span>}
    </div>
  );
}
