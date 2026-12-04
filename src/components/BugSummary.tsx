import type { ReactNode } from 'react';
import type { BugStatus } from '@/db/schema';
import { BUG_STATUS_COLORS, BUG_STATUS_LABELS, bugPreview } from '@/lib/bugs';
import { Section } from './ui';

/** New (red), WIP (yellow) or Fixed (green). */
export function BugStatusBadge({ status }: { status: BugStatus }) {
  const color = BUG_STATUS_COLORS[status];
  return (
    <span
      data-status={status}
      className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold"
      style={{ color, background: `color-mix(in srgb, ${color} 16%, var(--surface))` }}
    >
      {BUG_STATUS_LABELS[status]}
    </span>
  );
}

/**
 * One bug report as a collapsible row, closed by default and tinted by its status, so the list
 * reads at a glance. The closed row shows the number, status, first line and who reported it when.
 */
export function BugRow({
  id,
  status,
  description,
  meta,
  defaultOpen = false,
  children,
}: {
  id: number;
  status: BugStatus;
  description: string;
  /** Who reported it and when, under the preview. */
  meta: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <Section
      defaultOpen={defaultOpen}
      color={BUG_STATUS_COLORS[status]}
      title={
        <span className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-sm text-muted">#{id}</span>
          <BugStatusBadge status={status} />
          <span className="min-w-0 truncate text-sm">{bugPreview(description)}</span>
        </span>
      }
      hint={meta}
    >
      {children}
    </Section>
  );
}
