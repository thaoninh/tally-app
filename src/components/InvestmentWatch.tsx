'use client';

import { offline } from '@/lib/friendly-error';
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpToLine, Check, Plus, RefreshCw, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { addWatchSymbol, removeWatchSymbol, saveWatchOrder } from '@/app/actions';
import { money, signedMoney } from '@/lib/format';
import { moveSymbol, type Quote } from '@/lib/quotes';
import type { InvestmentWatchData } from '@/server/quotes';
import { useAction, useToast } from './Feedback';
import { buttonClass } from './ui';
import Link from 'next/link';
import { holdingHref } from '@/lib/holding-groups';

const COLOR = '#6366f1';
const OPEN_KEY = 'tally:investment-watch:open';
const LIST_KEY = 'tally:investment-watch:watchlist-open';
const REFRESH_MS = 2 * 60 * 1000;

const price = (q: Quote) => new Intl.NumberFormat('en-US', { style: 'currency', currency: q.currency || 'USD', maximumFractionDigits: q.price < 1 ? 4 : 2 }).format(q.price);
const pct = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${Math.abs(n).toFixed(2)}%`;
const tone = (n: number) => (n > 0 ? 'text-pos' : n < 0 ? 'text-neg' : 'text-muted');
const chip = (n: number) => (n > 0 ? 'bg-pos/10 text-pos' : n < 0 ? 'bg-neg/10 text-neg' : 'bg-surface-2 text-muted');

/** Remembers whether a <details> was left open, per device. */
function useRemembered(key: string, fallback: boolean) {
  const [open, setOpen] = useState(fallback);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved !== null) setOpen(saved === '1');
    } catch {}
  }, [key]);
  const toggle = (value: boolean) => {
    setOpen(value);
    try {
      localStorage.setItem(key, value ? '1' : '0');
    } catch {}
  };
  return [open, toggle] as const;
}

function Chevron() {
  return (
    <svg viewBox="0 0 20 20" className="size-5 shrink-0 text-muted transition group-open:rotate-180" aria-hidden>
      <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function QuoteRow({ symbol, name, quote, extra, action, href }: { symbol: string; name: string | null; quote: Quote | null; extra?: React.ReactNode; action?: React.ReactNode; href?: string }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{symbol}</span>
        {name && <span className="block truncate text-xs text-muted">{name}</span>}
      </span>
      <span className="text-right">
        <span className="num block text-sm font-medium">{quote ? price(quote) : '—'}</span>
        {quote ? (
          <span className={`num block text-xs ${tone(quote.change)}`}>
            {quote.change > 0 ? '+' : quote.change < 0 ? '-' : ''}
            {Math.abs(quote.change).toFixed(2)}
          </span>
        ) : (
          <span className="block text-xs text-muted">No price</span>
        )}
      </span>
      <span className={`num w-[4.5rem] shrink-0 rounded-lg px-1.5 py-1 text-center text-xs font-semibold ${chip(quote?.change ?? 0)}`}>{quote ? pct(quote.changePercent) : '—'}</span>
      {extra}
    </>
  );
  return (
    <li className="flex min-h-11 items-center gap-3 py-2">
      {href ? (
        <Link href={href} className="flex min-w-0 flex-1 items-center gap-3" aria-label={`${symbol}: see your holding`}>
          {body}
        </Link>
      ) : (
        body
      )}
      {action}
    </li>
  );
}

type OrderItem = { symbol: string; name: string | null };

/** Tap-to-move ordering (buttons work better than dragging on a phone). Saved when you tap Done. */
function useReorder(list: 'holdings' | 'watchlist', symbols: string[]) {
  const router = useRouter();
  const [order, setOrder] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  return {
    editing: order !== null,
    order: order ?? symbols,
    saving,
    error,
    begin: () => {
      setError(null);
      setOrder(symbols);
    },
    move: (from: number, by: number) => setOrder((o) => (o ? moveSymbol(o, from, by) : o)),
    done: () =>
      start(async () => {
        if (!order) return;
        const result = await saveWatchOrder(list, order).catch(offline);
        if (!result.ok) return setError(result.error);
        setOrder(null);
        router.refresh();
      }),
  };
}

function ReorderButton({ r, label }: { r: ReturnType<typeof useReorder>; label: string }) {
  return r.editing ? (
    <button type="button" onClick={r.done} disabled={r.saving} className={`${buttonClass.primary} min-h-11 px-3 py-1.5`}>
      <Check className="size-4" aria-hidden /> {r.saving ? 'Saving…' : 'Done'}
    </button>
  ) : (
    <button type="button" onClick={r.begin} className={`${buttonClass.ghost} min-h-11`} aria-label={`Change the order of ${label}`}>
      <ArrowUpDown className="size-4" aria-hidden />
      <span className="text-xs">Reorder</span>
    </button>
  );
}

const moveBtn = 'grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-2 hover:text-ink disabled:opacity-30';

/** The list while you're reordering it: each ticker with top / up / down. */
function OrderEditor({ r, items }: { r: ReturnType<typeof useReorder>; items: OrderItem[] }) {
  const names = new Map(items.map((i) => [i.symbol, i.name]));
  const last = r.order.length - 1;
  return (
    <>
      <p className="mb-1 text-xs text-muted">Move the tickers you care most about to the top, then tap Done.</p>
      {r.error && <p className="mb-1 text-xs text-neg">{r.error}</p>}
      <ul className="divide-y divide-line" data-testid="order-editor">
        {r.order.map((symbol, i) => (
          <li key={symbol} className="flex min-h-11 items-center gap-1.5 py-1.5">
            <span className="w-5 shrink-0 text-right text-xs text-muted num">{i + 1}</span>
            <span className="min-w-0 flex-1 pl-1">
              <span className="block text-sm font-semibold">{symbol}</span>
              {names.get(symbol) && <span className="block truncate text-xs text-muted">{names.get(symbol)}</span>}
            </span>
            <button type="button" className={moveBtn} disabled={i === 0} onClick={() => r.move(i, -Infinity)} aria-label={`Move ${symbol} to the top`}>
              <ArrowUpToLine className="size-4" aria-hidden />
            </button>
            <button type="button" className={moveBtn} disabled={i === 0} onClick={() => r.move(i, -1)} aria-label={`Move ${symbol} up`}>
              <ArrowUp className="size-4" aria-hidden />
            </button>
            <button type="button" className={moveBtn} disabled={i === last} onClick={() => r.move(i, 1)} aria-label={`Move ${symbol} down`}>
              <ArrowDown className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function AddSymbol() {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    start(async () => {
      setError(null);
      const result = await addWatchSymbol(value).catch(offline);
      if (!result.ok) return setError(result.error);
      setValue('');
      router.refresh();
    });
  };
  return (
    <form onSubmit={submit} className="mb-2">
      <div className="flex gap-2">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Ticker, e.g. NVDA"
          aria-label="Ticker to watch"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={20}
          className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-base uppercase outline-none placeholder:normal-case focus:border-accent sm:text-sm"
        />
        <button type="submit" disabled={pending || !value.trim()} className={`${buttonClass.primary} min-h-11`}>
          <Plus className="size-4" aria-hidden /> {pending ? 'Adding…' : 'Add'}
        </button>
      </div>
      {error && <p className="mt-1.5 text-xs text-neg">{error}</p>}
    </form>
  );
}

function RemoveSymbol({ symbol }: { symbol: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const act = useAction();
  const toast = useToast();
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`Stop watching ${symbol}`}
      onClick={() =>
        start(async () => {
          // Easy to add back, so no confirm: an Undo on the toast instead, and an error toast on failure.
          const done = await act(() => removeWatchSymbol(symbol));
          if (!done.ok) return;
          router.refresh();
          toast.success(`Stopped watching ${symbol}`, {
            label: 'Undo',
            run: () => start(async () => {
              const back = await act(() => addWatchSymbol(symbol));
              if (back.ok) router.refresh();
            }),
          });
        })
      }
      className="-mr-2 grid size-11 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-surface-2 hover:text-neg disabled:opacity-50"
    >
      <X className="size-4" aria-hidden />
    </button>
  );
}

export function InvestmentWatch({ data }: { data: InvestmentWatchData }) {
  const router = useRouter();
  const [open, setOpen] = useRemembered(OPEN_KEY, true);
  const [listOpen, setListOpen] = useRemembered(LIST_KEY, data.watchlist.length > 0);
  const [refreshing, start] = useTransition();
  const refresh = () => start(() => router.refresh());
  const { rows, total } = data.holdings;
  const holdingOrder = useReorder('holdings', rows.map((r) => r.symbol));
  const watchOrder = useReorder('watchlist', data.watchlist.map((w) => w.symbol));

  // A link to /#watchlist (Investments, a holding's page) opens the panel and the watchlist and
  // scrolls to it; the panel streams in after the page, so the browser's own jump can miss it.
  const watchlistRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (window.location.hash !== '#watchlist') return;
    setOpen(true);
    setListOpen(true);
    requestAnimationFrame(() => watchlistRef.current?.scrollIntoView({ block: 'start' }));
    // Only on arrival.
  }, []);

  // While the panel is open and a market is trading, keep the prices current.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!open || !data.marketOpen) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && refreshRef.current(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [open, data.marketOpen]);

  const time = new Date(data.asOf).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const hint =
    total.priced > 0 ? (
      <>
        Holdings today <span className={`num font-semibold ${tone(total.dayChangeCents)}`}>{signedMoney(total.dayChangeCents)} ({pct(total.changePercent)})</span>
      </>
    ) : (
      'Prices and today’s moves'
    );

  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className="group card mt-4 overflow-hidden border-l-4"
      style={{ borderLeftColor: COLOR, background: `color-mix(in srgb, ${COLOR} 7%, var(--surface))` }}
      data-testid="investment-watch"
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 p-4 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: COLOR }} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold">Investment watch</span>
          <span className="block truncate text-xs text-muted">{hint}</span>
        </span>
        <span className={`hidden rounded-full px-2 py-0.5 text-xs font-medium sm:inline ${data.marketOpen ? 'bg-pos/10 text-pos' : 'bg-surface-2 text-muted'}`}>
          {data.marketOpen ? 'Market open' : 'Market closed'}
        </span>
        <Chevron />
      </summary>

      <div className="border-t px-4 pb-4 pt-3 sm:px-5 sm:pb-5" style={{ borderTopColor: `color-mix(in srgb, ${COLOR} 25%, var(--line))` }}>
        <div className="mb-1 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Your holdings</h3>
          <span className="-mr-2 flex items-center">
            {rows.length > 1 && <ReorderButton r={holdingOrder} label="your holdings" />}
            {!holdingOrder.editing && (
              <button type="button" onClick={refresh} disabled={refreshing} className={`${buttonClass.ghost} min-h-11`} aria-label="Refresh prices">
                <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden />
                <span className="text-xs">{time}</span>
              </button>
            )}
          </span>
        </div>
        {holdingOrder.editing ? (
          <OrderEditor r={holdingOrder} items={rows} />
        ) : rows.length === 0 ? (
          <p className="py-3 text-sm text-muted">No tickers in your holdings yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <QuoteRow
                key={r.symbol}
                symbol={r.symbol}
                name={r.name}
                quote={r.quote}
                href={holdingHref(r.symbol)}
                extra={
                  <span className={`num hidden w-24 shrink-0 text-right text-xs sm:block ${tone(r.dayChangeCents ?? 0)}`} title="Your position today">
                    {r.dayChangeCents === null ? '' : signedMoney(r.dayChangeCents)}
                  </span>
                }
              />
            ))}
          </ul>
        )}

        <details
          ref={watchlistRef}
          id="watchlist"
          open={listOpen}
          onToggle={(e) => setListOpen((e.currentTarget as HTMLDetailsElement).open)}
          className="group/list mt-3 scroll-mt-20 rounded-xl border border-line bg-surface"
        >
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
            <span className="flex-1 text-sm font-semibold">
              Watchlist <span className="font-normal text-muted">{data.watchlist.length ? `(${data.watchlist.length})` : '· optional'}</span>
            </span>
            <svg viewBox="0 0 20 20" className="size-5 shrink-0 text-muted transition group-open/list:rotate-180" aria-hidden>
              <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </summary>
          <div className="border-t border-line px-3 pb-2 pt-3">
            {data.watchlist.length > 1 && (
              <div className="-mr-2 -mt-1 mb-1 flex justify-end">
                <ReorderButton r={watchOrder} label="your watchlist" />
              </div>
            )}
            {!watchOrder.editing && <AddSymbol />}
            {watchOrder.editing ? (
              <OrderEditor r={watchOrder} items={data.watchlist} />
            ) : data.watchlist.length === 0 ? (
              <p className="py-2 text-xs text-muted">Follow tickers you don’t own. They show here with today’s move.</p>
            ) : (
              <ul className="divide-y divide-line">
                {data.watchlist.map((w) => (
                  <QuoteRow key={w.symbol} symbol={w.symbol} name={w.name} quote={w.quote} action={<RemoveSymbol symbol={w.symbol} />} />
                ))}
              </ul>
            )}
          </div>
        </details>
        <p className="mt-2 text-[11px] text-muted">Prices from Yahoo Finance, with Finnhub as a backup. They may be delayed up to 15 minutes.</p>
      </div>
    </details>
  );
}

export function InvestmentWatchSkeleton({ message = 'Loading prices…' }: { message?: string }) {
  return (
    <div className="card mt-4 border-l-4 p-4 sm:px-5" style={{ borderLeftColor: COLOR }}>
      <p className="text-base font-semibold">Investment watch</p>
      <p className="text-xs text-muted">{message}</p>
    </div>
  );
}
