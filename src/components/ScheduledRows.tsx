import { CalendarClock } from 'lucide-react';
import type { ScheduledLine } from '@/lib/scheduled';
import { Money } from './ui';

/**
 * Entries dated after today, listed under a period's actual numbers and not counted in them yet
 * (src/lib/scheduled.ts). Nothing shows when there are none.
 */
export function ScheduledRows({ lines, className = '' }: { lines: ScheduledLine[]; className?: string }) {
  if (lines.length === 0) return null;
  return (
    <div className={`text-xs text-muted ${className}`} data-testid="scheduled">
      <p className="flex items-center gap-1.5 font-medium">
        <CalendarClock className="size-3.5 shrink-0" aria-hidden />
        Dated after today, not counted yet
      </p>
      <ul className="mt-1 space-y-1">
        {lines.map((l) => (
          <li key={l.key} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate">
              {l.label} · {l.name}
            </span>
            <Money cents={l.cents} signed colored className="shrink-0" />
          </li>
        ))}
      </ul>
    </div>
  );
}
