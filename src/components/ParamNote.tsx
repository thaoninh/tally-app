import { Info } from 'lucide-react';

/** A note when part of the page's address couldn't be read, e.g. "Unknown month 2026-13; showing December 2026." */
export function ParamNote({ note }: { note: string | null | undefined }) {
  if (!note) return null;
  return (
    <p role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{note}</span>
    </p>
  );
}
