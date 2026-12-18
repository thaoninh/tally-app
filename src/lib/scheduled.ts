/**
 * Entries dated after today (usually added by hand ahead of time). They are not part of a period's
 * actual numbers yet (countedTransactions stops at today), so pages list them apart, as
 * "Scheduled, Dec 31" (QA 2026-12-18).
 */
import type { ReportTxn } from './report';
import { shortDate } from './format';
import type { TILES } from './tiles';

export type ScheduledLine = {
  key: string;
  date: string;
  /** "Scheduled, Dec 31". */
  label: string;
  name: string;
  /** Money in positive, money out negative. */
  cents: number;
};

export const scheduledLabel = (date: string) => `Scheduled, ${shortDate(date)}`;

/** Earliest first; `tile` keeps only what that Cash flow number would count once the date comes. */
export function scheduledLines(rows: ReportTxn[], tile?: (typeof TILES)[keyof typeof TILES]): ScheduledLine[] {
  return rows
    .filter((r) => {
      if (!tile) return true;
      if (tile.flag) return r.kind === 'expense' && (tile.flag === 'fixed' ? r.fixedCost : r.recurring);
      return r.area === tile.area && (tile.net || r.kind === tile.kind);
    })
    .sort((a, b) => a.date.localeCompare(b.date) || (a.id ?? 0) - (b.id ?? 0))
    .map((r) => ({
      key: `${r.id ?? r.merchant}-${r.splitId ?? ''}-${r.date}`,
      date: r.date,
      label: scheduledLabel(r.date),
      name: r.merchant,
      cents: r.kind === 'income' ? r.cents : -r.cents,
    }));
}
