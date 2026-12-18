import Link from 'next/link';
import { after } from 'next/server';
import { PerformancePanel, type PerformanceRow } from '@/components/PerformancePanel';
import { Card, Empty } from '@/components/ui';
import { and, asc, gte, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { balanceHistory } from '@/db/schema';
import { money, timeAgo } from '@/lib/format';
import { holdingsReturn, rangeStart, RANGES, seriesReturn, type Range } from '@/lib/performance';
import type { AccountRow, HoldingRow } from '@/server/data';
import { BENCHMARKS, priceSeries, priceSymbol, refreshPrices } from '@/server/prices';

/** Clearly different hues, so no two accounts look alike. */
const LINE_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#db2777', '#0891b2', '#7c3aed', '#ea580c', '#65a30d', '#be123c', '#0d9488', '#a16207', '#4f46e5'];
/** Past the list, spread more hues evenly around the color wheel. */
const colorFor = (i: number) => LINE_COLORS[i] ?? `hsl(${Math.round((i * 137.5) % 360)} 70% 45%)`;

const SUBTYPE_LABELS: Record<string, string> = {
  brokerage: 'Individual',
  'non-taxable brokerage account': 'Individual',
  '401k': '401(k)',
  '403b': '403(b)',
  '457b': '457(b)',
  'roth 401k': 'Roth 401(k)',
  ira: 'IRA',
  roth: 'Roth IRA',
  'sep ira': 'SEP IRA',
  'simple ira': 'SIMPLE IRA',
  hsa: 'HSA',
  '529': '529',
  pension: 'Pension',
  'cash management': 'Cash management',
};
export const accountKind = (a: { subtype: string | null; type: string }) =>
  (a.subtype && SUBTYPE_LABELS[a.subtype.toLowerCase()]) ?? (a.type === 'retirement' ? 'Retirement' : 'Investment');

const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function Performance({
  db,
  holdings,
  accounts,
  range,
  bench,
  today,
  query,
  colorOrder,
  selectedId,
}: {
  db: Db;
  holdings: HoldingRow[];
  accounts: AccountRow[];
  range: Range;
  bench: (typeof BENCHMARKS)[number];
  today: string;
  /** Other search params to keep in the links. */
  query: Record<string, string>;
  /** Every investment account in display order, so each keeps its color when one is opened. */
  colorOrder: number[];
  /** The account opened for details, if any. */
  selectedId: number | null;
}) {
  const symbolOf = (h: HoldingRow) => priceSymbol(h.ticker, h.type, h.isCash);
  const symbols = [bench.symbol, ...holdings.map(symbolOf).filter((s): s is string => s !== null)];
  // Fetch missing or day-old prices, but don't hold the page up for long; the rest finish afterwards.
  const refresh = refreshPrices(db, symbols).catch((e) => console.error('Price refresh failed', e));
  await Promise.race([refresh, wait(6000)]);
  after(() => refresh);

  const from = rangeStart(range, today);
  const prices = await priceSeries(db, symbols, from);
  const calendar = (prices.get(bench.symbol) ?? []).map((c) => c.date);
  const benchReturn = seriesReturn(prices.get(bench.symbol), calendar);
  const historyRows = await db
    .select()
    .from(balanceHistory)
    .where(and(inArray(balanceHistory.accountId, accounts.length ? accounts.map((a) => a.id) : [-1]), gte(balanceHistory.date, from)))
    .orderBy(asc(balanceHistory.date));
  const history = new Map<number, { date: string; close: number }[]>();
  for (const h of historyRows) history.set(h.accountId, [...(history.get(h.accountId) ?? []), { date: h.date, close: h.balanceCents }]);

  const rows = accounts
    .map((a) => {
      const r = holdingsReturn(
        holdings
          .filter((h) => h.accountId === a.id)
          .map((h) => ({
            symbol: symbolOf(h),
            valueCents: h.valueCents,
            isCash: h.isCash,
          })),
        prices,
        calendar,
      );
      const index = colorOrder.indexOf(a.id);
      const color = colorFor(index < 0 ? 0 : index);
      if (r.points || r.totalCents > 0)
        return {
          account: a,
          color,
          ...r,
          points: r.points as (number | null)[] | null,
          fromBalance: false,
        };
      // No holdings reported: use the account's own balance history, which includes deposits.
      const series = (history.get(a.id) ?? []).filter((c) => c.close > 0);
      const start = series[0]?.date ?? '';
      const days = calendar.filter((d) => d >= start);
      const points = series.length >= 2 && days.length >= 2 ? seriesReturn(series, days) : null;
      // Line up with the calendar: no point before the history starts.
      const offset = calendar.length - days.length;
      const aligned = points && calendar.map((_, i) => (i < offset ? null : points[i - offset]!));
      return {
        account: a,
        color,
        points: aligned,
        coveredCents: 0,
        totalCents: a.balanceCents,
        fromBalance: true,
      };
    })
    .filter((r) => r.totalCents > 0);
  const charted = rows.filter((r) => r.points);
  const data = calendar.map((date, i) => {
    const point: Record<string, number | string> = { date };
    if (benchReturn) point.bench = benchReturn[i]!;
    for (const r of charted) if (r.points![i] !== null && r.points![i] !== undefined) point[`a${r.account.id}`] = r.points![i]!;
    return point;
  });
  const benchTotal = benchReturn?.at(-1) ?? null;
  const href = (change: Record<string, string>) => `?${new URLSearchParams({ ...query, range, bench: bench.symbol, ...change })}`;
  const panelRows: PerformanceRow[] = rows.map((r) => {
    const total = r.points?.at(-1) ?? null;
    const partial = !r.fromBalance && r.coveredCents < r.totalCents;
    return {
      key: `a${r.account.id}`,
      name: r.account.name,
      kind: accountKind(r.account),
      // The brokerage's balance, labelled as such: Holdings values the same account at live prices (QA finding 13).
      detail: [
        [r.account.institutionName ?? 'Manual', r.account.mask ? `••${r.account.mask}` : null].filter(Boolean).join(' '),
        `Brokerage balance ${money(r.account.balanceCents)}${r.account.balanceUpdatedAt ? `, updated ${timeAgo(new Date(r.account.balanceUpdatedAt))}` : ''}`,
      ].join(' · '),
      color: r.color,
      total,
      diff: total === null || benchTotal === null ? null : total - benchTotal,
      note: r.fromBalance
        ? total === null
          ? 'No holdings reported; a balance line appears once there are a few days of history'
          : 'From its balance, since no holdings are reported; includes deposits and withdrawals'
        : total === null
          ? 'No public prices for these holdings'
          : partial
            ? `Based on ${Math.round((r.coveredCents / r.totalCents) * 100)}% of the account; some holdings have no public price`
            : null,
      href: `?${new URLSearchParams({ account: String(r.account.id), range, bench: bench.symbol })}#performance`,
    };
  });

  // One account open: how each of its holdings did over the same period.
  const selected = selectedId === null ? null : (rows.find((r) => r.account.id === selectedId) ?? null);
  const detail =
    selected &&
    holdings
      .filter((h) => h.accountId === selected.account.id)
      .map((h) => {
        const symbol = symbolOf(h);
        const ret = h.isCash ? 0 : (seriesReturn(symbol ? prices.get(symbol) : undefined, calendar)?.at(-1) ?? null);
        return {
          h,
          ret,
          weight: selected.totalCents > 0 ? h.valueCents / selected.totalCents : 0,
        };
      })
      .sort((x, y) => y.h.valueCents - x.h.valueCents);
  const priced = detail?.filter((d) => d.ret !== null && !d.h.isCash) ?? [];
  const best = priced.reduce<(typeof priced)[number] | null>((b, d) => (!b || d.ret! > b.ret! ? d : b), null);
  const worst = priced.reduce<(typeof priced)[number] | null>((w, d) => (!w || d.ret! < w.ret! ? d : w), null);
  const points = selected?.points ?? null;
  // Biggest fall from a high point during the period.
  let peak = -Infinity;
  let drawdown = 0;
  for (const v of (points ?? []).filter((x): x is number => x !== null)) {
    peak = Math.max(peak, 1 + v);
    drawdown = Math.min(drawdown, (1 + v) / peak - 1);
  }

  return (
    <Card
      title={
        <span id="performance" className="scroll-mt-24">
          {selected ? `${selected.account.name} vs benchmark` : 'Performance vs benchmark'}
        </span>
      }
      className="mt-4"
      action={
        <div className="flex flex-wrap justify-end gap-1">
          {RANGES.map((r) => (
            <Link
              key={r}
              href={href({ range: r })}
              aria-pressed={r === range}
              scroll={false}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2.5 text-xs font-semibold text-muted aria-pressed:bg-indigo-500 aria-pressed:text-white"
            >
              {r}
            </Link>
          ))}
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {BENCHMARKS.map((b) => (
          <Link
            key={b.symbol}
            href={href({ bench: b.symbol })}
            scroll={false}
            aria-pressed={b.symbol === bench.symbol}
            className="inline-flex min-h-11 items-center rounded-full border border-line px-3 text-xs font-medium text-muted aria-pressed:border-transparent aria-pressed:bg-ink aria-pressed:text-bg"
          >
            {b.label}
          </Link>
        ))}
        {selected && (
          <Link href={`?${new URLSearchParams({ range, bench: bench.symbol })}#performance`} scroll={false} className="ml-auto inline-flex min-h-11 items-center text-xs font-medium text-accent">
            ← All accounts
          </Link>
        )}
      </div>
      {!benchReturn ? (
        <Empty>Price history isn't available right now. Try again in a minute.</Empty>
      ) : (
        <>
          <PerformancePanel
            key={selectedId ?? 'all'}
            data={data}
            rows={panelRows}
            bench={{
              label: bench.label,
              symbol: bench.symbol,
              total: benchTotal!,
            }}
            selected={selected !== null}
          />

          {selected && detail && (
            <div className="mt-5 border-t border-line pt-4">
              <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2">
                <div className="rounded-xl bg-surface-2 p-3">
                  <p className="text-xs text-muted">Value now</p>
                  <p className="num whitespace-nowrap font-semibold">{money(selected.account.balanceCents)}</p>
                </div>
                <div className="rounded-xl bg-surface-2 p-3">
                  <p className="text-xs text-muted">
                    {selected.fromBalance ? 'Balance change' : 'Return'} ({range})
                  </p>
                  <p className={`num font-semibold ${(points?.at(-1) ?? 0) < 0 ? 'text-neg' : 'text-pos'}`}>{points ? pct(points.at(-1)!) : '—'}</p>
                </div>
                {selected.fromBalance && selected.account.costBasisCents !== null && (
                  <div className="rounded-xl bg-surface-2 p-3">
                    <p className="text-xs text-muted">Gain on what you put in</p>
                    <p className={`num font-semibold ${selected.account.balanceCents < selected.account.costBasisCents ? 'text-neg' : 'text-pos'}`}>
                      {money(selected.account.balanceCents - selected.account.costBasisCents)} ·{' '}
                      {pct((selected.account.balanceCents - selected.account.costBasisCents) / selected.account.costBasisCents)}
                    </p>
                  </div>
                )}
                <div className="rounded-xl bg-surface-2 p-3">
                  <p className="text-xs text-muted">Biggest drop</p>
                  <p className="num font-semibold text-neg">{!points ? '—' : drawdown < 0 ? pct(drawdown) : 'None'}</p>
                </div>
                {priced.length > 0 && (
                  <>
                    <div className="rounded-xl bg-surface-2 p-3">
                      <p className="text-xs text-muted">Best holding</p>
                      <p className="truncate font-semibold" title={best?.h.name}>
                        {best ? `${best.h.ticker ?? best.h.name} ${pct(best.ret!)}` : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-surface-2 p-3">
                      <p className="text-xs text-muted">Worst holding</p>
                      <p className="truncate font-semibold" title={worst?.h.name}>
                        {worst ? `${worst.h.ticker ?? worst.h.name} ${pct(worst.ret!)}` : '—'}
                      </p>
                    </div>
                  </>
                )}
              </div>

              {detail.length > 0 && <h3 className="mb-1 mt-4 text-sm font-semibold">Holdings over {range === 'YTD' ? 'this year' : `the last ${range}`}</h3>}
              <ul className="divide-y divide-line">
                {detail.map(({ h, ret, weight }) => (
                  <li key={h.securityId} className="flex items-center gap-3 py-2 text-sm">
                    <span
                      className="w-12 shrink-0 truncate rounded-md bg-surface-2 px-1 py-1 text-center text-[11px] font-bold sm:w-16 sm:px-1.5 sm:text-xs"
                      title={[h.ticker, h.name].filter(Boolean).join(' · ')}
                    >
                      {h.ticker ?? '—'}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 break-words leading-snug" title={h.name}>
                        {h.name}
                      </span>
                      <span className="mt-1 block h-1.5 rounded-full bg-surface-2">
                        <span
                          className="block h-1.5 rounded-full"
                          style={{
                            width: `${Math.max(1, weight * 100)}%`,
                            background: selected.color,
                          }}
                        />
                      </span>
                    </span>
                    <span className="shrink-0 text-right sm:w-24">
                      <span className="num block whitespace-nowrap font-medium">{money(h.valueCents)}</span>
                      <span className="block text-[11px] text-muted">{Math.round(weight * 100)}% of account</span>
                    </span>
                    <span className="shrink-0 text-right sm:w-20">
                      <span className={`num block font-semibold ${ret === null ? 'text-muted' : ret < 0 ? 'text-neg' : 'text-pos'}`}>
                        {h.isCash ? 'Cash' : ret === null ? '—' : pct(ret)}
                      </span>
                      {ret !== null && !h.isCash && (
                        <span className={`num block text-[11px] ${ret - benchTotal! >= 0 ? 'text-pos' : 'text-neg'}`}>
                          {ret - benchTotal! >= 0 ? '+' : '−'}
                          {(Math.abs(ret - benchTotal!) * 100).toFixed(1)} vs {bench.symbol}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="mt-3 text-[11px] text-muted">
            Shows how each account's current holdings moved over the period, with dividends reinvested; deposits and trades don't distort it. Prices from Yahoo
            Finance, updated daily. {!selected && 'Tap an account or its line to see its holdings.'}
          </p>
        </>
      )}
    </Card>
  );
}
