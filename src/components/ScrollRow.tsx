'use client';

import { ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { nextScrollLeft, scrollEdges } from '@/lib/scroll-edges';

export type ScrollEdges = { start: boolean; end: boolean };

/** Scrolls a ScrollRow most of a screen to the right (smoothly, unless the person asked for less motion). */
export function scrollRowRight(el: HTMLElement) {
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollTo({ left: nextScrollLeft(el.scrollLeft, el.clientWidth, el.scrollWidth), behavior: reduce ? 'auto' : 'smooth' });
}

/**
 * A row that scrolls sideways (filter chips, a wide table) with its edges faded where there is more to
 * see, so it's clear on a phone that the row goes on; the right fade goes away at the end, and none
 * shows when everything fits. Uses the `scroll-fade` class in globals.css. Import it from
 * `@/components/ui`.
 *
 * `fade="end"` fades only the right edge: for a table whose first column sticks to the left (Forecast
 * Milestones), where a left fade would dim that column.
 *
 * `arrow` adds a round › button on the right edge while there's more to the right (gone at the end),
 * for rows where a fade alone was missed (QA 2026-12-18: Transactions' view pills); `arrowClassName`
 * places it when the row bleeds past its parent (e.g. `-right-4 sm:right-0` for a `-mx-4` row).
 * `onEdges` hears when either edge changes, for a hint of the page's own (Forecast's "More columns").
 */
export function ScrollRow({
  children,
  className = '',
  label,
  fade = 'both',
  arrow = false,
  arrowClassName = 'right-0',
  onEdges,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
  fade?: 'both' | 'end';
  arrow?: boolean;
  arrowClassName?: string;
  onEdges?: (edges: ScrollEdges) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const onEdgesRef = useRef(onEdges);
  useEffect(() => {
    onEdgesRef.current = onEdges;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let last = '';
    const update = () => {
      const edges = scrollEdges(el.scrollLeft, el.clientWidth, el.scrollWidth);
      el.dataset.start = String(edges.start);
      el.dataset.end = String(edges.end);
      const key = `${edges.start}${edges.end}`;
      if (key === last) return;
      last = key;
      setAtEnd(edges.end);
      onEdgesRef.current?.(edges);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    // The row's own size and its content's (chips added, a table re-rendered wider) both move the end.
    const observer = new ResizeObserver(update);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => {
      el.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, []);
  const row = (
    // A scrollable region must be reachable by keyboard; the label names it for screen readers.
    <div
      ref={ref}
      className={`scroll-fade ${className}`}
      data-fade={fade}
      role={label ? 'region' : undefined}
      aria-label={label}
      tabIndex={label ? 0 : undefined}
    >
      {children}
    </div>
  );
  if (!arrow) return row;
  return (
    <div className="relative">
      {row}
      {!atEnd && (
        // Out of the tab order: the row itself takes the arrow keys. A 44 px tap area around a small circle.
        <button
          type="button"
          tabIndex={-1}
          aria-label={label ? `Show more ${label.toLowerCase()}` : 'Show more'}
          className={`absolute inset-y-0 grid w-11 place-items-center ${arrowClassName}`}
          onClick={() => ref.current && scrollRowRight(ref.current)}
        >
          <span className="grid size-8 place-items-center rounded-full border border-line bg-surface text-muted shadow-md">
            <ChevronRight className="size-4" aria-hidden />
          </span>
        </button>
      )}
    </div>
  );
}
