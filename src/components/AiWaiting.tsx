import { BellRing, Loader2 } from 'lucide-react';

/** Shown while Gemini writes in the background (bug #21): the person can leave and is notified. */
export function AiWaiting({ what }: { what: string }) {
  return (
    <div className="mt-3 flex items-start gap-3 rounded-xl bg-surface-2 p-3 text-sm" role="status" data-testid="ai-waiting">
      <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-accent" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium">Gemini is writing your {what}.</p>
        <p className="mt-0.5 text-xs text-muted">
          It can take a few minutes. You can leave this page: <BellRing className="inline size-3" aria-hidden /> we’ll notify you when it’s ready, and it will be
          here when you come back.
        </p>
      </div>
    </div>
  );
}
