import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { money } from '@/lib/format';
import { Money } from './ui';

export const sharesFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
export const priceFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;

/** "+$1,234.00 · +5.2%" in green, or red for a loss. Nothing when there's no cost basis. */
export function Gain({ gain, cost, className = '' }: { gain: number | null; cost: number; className?: string }) {
  if (gain === null) return null;
  return (
    <span className={`num ${gain < 0 ? 'text-neg' : 'text-pos'} ${className}`}>
      {gain >= 0 ? '+' : ''}
      {money(gain)}
      {cost > 0 ? ` · ${pct(gain / cost)}` : ''}
    </span>
  );
}

/** "12.5 shares" or "1 share". */
export const sharesLabel = (n: number) => `${sharesFormat.format(n)} share${n === 1 ? '' : 's'}`;

/**
 * One holding (or a ticker added up across accounts) in a list, tapping through to its detail page.
 * Two lines so nothing important is cut off on a phone: name and value on top,
 * shares × price (never truncated, wraps if needed) and gain below.
 */
export function HoldingLine({
  href,
  ticker,
  name,
  isCash,
  quantity,
  price,
  valueCents,
  gainCents,
  costCents,
  color,
  note,
  dots,
}: {
  href: string;
  ticker: string | null;
  name: string;
  isCash: boolean;
  quantity: number;
  price: number;
  valueCents: number;
  gainCents: number | null;
  costCents: number;
  /** Institution color for the ticker chip's edge. */
  color?: string;
  /** Extra detail after shares × price, e.g. "2 accounts · 12%" or "edited by you". */
  note?: ReactNode;
  /** Small colored dots, e.g. one per account holding it. */
  dots?: string[];
}) {
  return (
    <Link href={href} className="group/holding flex min-h-14 items-center gap-3 py-2.5" aria-label={`${ticker ?? name}: see details`}>
      <span
        className={`flex h-10 w-12 shrink-0 items-center rounded-lg bg-surface-2 px-1 text-[11px] font-bold sm:w-16 sm:text-xs ${color ? 'border-l-4' : ''}`}
        style={color ? { borderLeftColor: color } : undefined}
        aria-hidden
      >
        <span className="block w-full truncate text-center">{ticker ?? (isCash ? 'Cash' : '—')}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-2">
          <span className="line-clamp-2 min-w-0 flex-1 break-words text-sm font-medium leading-snug" title={name}>
            {name}
          </span>
          <Money cents={valueCents} className="shrink-0 text-sm font-semibold" />
        </span>
        {/* Shares and gain share a line when they fit; otherwise the gain drops below, right-aligned. */}
        <span className="mt-0.5 flex flex-wrap items-baseline gap-x-3 text-xs">
          {!isCash && (
            <span className="num whitespace-nowrap font-medium text-ink">
              {sharesLabel(quantity)} <span className="font-normal text-muted">× {priceFormat.format(price)}</span>
            </span>
          )}
          <Gain gain={gainCents} cost={costCents} className="ml-auto whitespace-nowrap" />
        </span>
        {(note || (dots && dots.length > 0)) && (
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
            {note && <span className="min-w-0 truncate">{note}</span>}
            {dots && dots.length > 0 && (
              <span className="inline-flex shrink-0 gap-0.5" aria-hidden>
                {dots.map((c, i) => (
                  <span key={i} className="size-2 rounded-full" style={{ background: c }} />
                ))}
              </span>
            )}
          </span>
        )}
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted transition group-hover/holding:translate-x-0.5" aria-hidden />
    </Link>
  );
}
