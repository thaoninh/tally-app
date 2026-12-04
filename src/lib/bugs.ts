import type { BugStatus } from '@/db/schema';

export const BUG_STATUS_LABELS: Record<BugStatus, string> = { new: 'New', wip: 'WIP', fixed: 'Fixed' };

/** Each report's tint on the Bug reports page: New is red, WIP yellow, Fixed green. */
export const BUG_STATUS_COLORS: Record<BugStatus, string> = { new: 'var(--neg)', wip: 'var(--yellow)', fixed: 'var(--pos)' };

/** The one-line preview shown on a collapsed report: its first non-blank line, cut to `max` characters. */
export function bugPreview(description: string, max = 100): string {
  const line = description.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** Screenshots are resized in the browser first; this is the most one image may have (decoded bytes). */
export const MAX_BUG_IMAGE_BYTES = 2 * 1024 * 1024;
/** Server actions carry base64, so count its characters; 3.6 MB stays below the 4 MB action limit. */
export const MAX_BUG_IMAGE_TOTAL_CHARS = 3_600_000;
/** The browser shrinks each image to about this size, so five of them still fit in one action. */
export const BUG_IMAGE_TARGET_BYTES = 500 * 1024;
export const BUG_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** How many photos or screenshots one report can carry. */
export const MAX_BUG_IMAGES = 5;

export type BugCommandInput = {
  id: number;
  description: string;
  page: string | null;
  reporter: string;
  /** When it was reported, as an ISO timestamp. */
  createdAt: string;
  /** Screenshot ids, in display order. */
  imageIds: number[];
  /** Comments so far, oldest first. */
  comments?: { author: string; createdAt: string; body: string }[];
  /** The app's address, such as https://your-tally.vercel.app. */
  origin: string;
};

const stamp = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

/** A ready-to-paste prompt for a coding agent to fix one bug report. */
export function bugFixCommand(b: BugCommandInput): string {
  const origin = b.origin.replace(/\/$/, '');
  const lines = [
    `Fix this bug in the Tally repo (thaoninh/tally), verify it, then mark bug #${b.id} as Fixed in Tally (${origin}/bugs).`,
    '',
    `Bug #${b.id}`,
    `Reported by: ${b.reporter}`,
    `Reported on: ${stamp(b.createdAt)}`,
    `Page: ${b.page ? `${origin}${b.page}` : 'not recorded'}`,
  ];
  if (b.imageIds.length === 1) lines.push(`Screenshot: attached in Tally at ${origin}/api/bug-reports/${b.id}/images/${b.imageIds[0]} (sign in to view)`);
  if (b.imageIds.length > 1) {
    lines.push(`${b.imageIds.length} screenshots attached in Tally (sign in to view):`);
    for (const imageId of b.imageIds) lines.push(`- ${origin}/api/bug-reports/${b.id}/images/${imageId}`);
  }
  lines.push('', 'Description:', b.description.trim());
  if (b.comments?.length) {
    lines.push('', 'Comments:');
    for (const c of b.comments) lines.push(`- ${c.author} (${stamp(c.createdAt)}): ${c.body.trim()}`);
  }
  return lines.join('\n');
}
