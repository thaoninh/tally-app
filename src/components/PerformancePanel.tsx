'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export type PerformanceRow = {
  key: string;
  name: string;
  kind: string;
  /** "Charles Schwab ••6801 · Brokerage balance $1,234.00, updated 3 h ago" */
  detail: string;
  color: string;
  total: number | null;
  diff: number | null;
  note: string | null;
  href: string;
};

const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
const dayText = (d: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
const tickDay = (d: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

export function PerformancePanel({
  data,
  rows,
  bench,
  selected,
}: {
  data: Record<string, number | string>[];
  rows: PerformanceRow[];
  bench: { label: string; symbol: string; total: number };
  /** True when one account is open: its row isn't a link then. */
  selected: boolean;
}) {
  const router = useRouter();
  const [hover, setHover] = useState<string | null>(null);
  const charted = rows.filter((r) => r.total !== null);
  const label = (key: string) => (key === 'bench' ? bench.label : (rows.find((r) => r.key === key)?.name ?? key));
  const dim = (key: string) => hover !== null && hover !== key;

  return (
    <>
      <div className="h-[280px] w-full" role="img" aria-label="Percent change of each account and the benchmark">
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} onMouseLeave={() => setHover(null)}>
            <XAxis dataKey="date" tickFormatter={tickDay} tickLine={false} axisLine={false} minTickGap={40} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
            <YAxis tickFormatter={(v) => `${Math.round(Number(v) * 100)}%`} tickLine={false} axisLine={false} width={44} tick={{ fill: 'var(--muted)', fontSize: 11 }} domain={['auto', 'auto']} />
            <ReferenceLine y={0} stroke="var(--line)" />
            <Tooltip
              contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, color: 'var(--ink)', fontSize: 13 }}
              labelFormatter={(d) => dayText(String(d))}
              formatter={(v, key) => [pct(Number(v)), label(String(key))]}
              itemSorter={(item) => -Number(item.value)}
            />
            <Line
              dataKey="bench"
              name="bench"
              type="monotone"
              stroke="var(--muted)"
              strokeWidth={2}
              strokeDasharray="6 4"
              strokeOpacity={dim('bench') ? 0.25 : 1}
              dot={false}
              activeDot={false}
              isAnimationActive={false}
            />
            {/* Wide invisible copies under the lines, so they're easy to hover and tap. */}
            {charted.map((r) => (
              <Line
                key={`hit-${r.key}`}
                dataKey={r.key}
                name={`hit-${r.key}`}
                type="monotone"
                stroke="transparent"
                strokeWidth={14}
                dot={false}
                activeDot={false}
                tooltipType="none"
                legendType="none"
                isAnimationActive={false}
                connectNulls
                className={selected ? undefined : 'cursor-pointer'}
                onMouseEnter={() => setHover(r.key)}
                onMouseLeave={() => setHover(null)}
                onClick={() => !selected && router.push(r.href, { scroll: false })}
              />
            ))}
            {charted.map((r) => (
              <Line
                key={r.key}
                dataKey={r.key}
                name={r.key}
                type="monotone"
                stroke={r.color}
                strokeWidth={hover === r.key ? 4 : 2.5}
                strokeOpacity={dim(r.key) ? 0.2 : 1}
                dot={false}
                activeDot={dim(r.key) ? false : { r: 4 }}
                isAnimationActive={false}
                connectNulls
                className={selected ? undefined : 'cursor-pointer'}
                onMouseEnter={() => setHover(r.key)}
                onMouseLeave={() => setHover(null)}
                onClick={() => !selected && router.push(r.href, { scroll: false })}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>

      <ul className="mt-4 divide-y divide-line">
        <li
          className={`flex items-center justify-between gap-3 py-2 text-sm transition-opacity ${dim('bench') ? 'opacity-50' : ''}`}
          onMouseEnter={() => setHover('bench')}
          onMouseLeave={() => setHover(null)}
        >
          <span className="flex items-center gap-2 font-medium">
            <span className="h-0.5 w-4 border-t-2 border-dashed border-muted" aria-hidden />
            {bench.label} <span className="text-xs text-muted">({bench.symbol})</span>
          </span>
          <span className="num font-semibold">{pct(bench.total)}</span>
        </li>
        {rows.map((r) => {
          const body = (
            <>
              <span className="min-w-0">
                <span className="flex items-start gap-2 font-medium">
                  <span className="mt-2 h-1.5 w-4 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden />
                  {/* Wraps instead of cutting off on a phone (QA finding 26). */}
                  <span className="line-clamp-2 min-w-0 break-words leading-snug">
                    {r.name} <span className="whitespace-nowrap rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-muted">{r.kind}</span>
                  </span>
                </span>
                <span className="ml-6 block text-xs text-muted">{r.detail}</span>
                {r.note && <span className="ml-6 block text-[11px] text-muted">{r.note}</span>}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="text-right">
                  <span className="num block font-semibold">{r.total === null ? '—' : pct(r.total)}</span>
                  {r.diff !== null && (
                    <span className={`num block text-[11px] font-medium ${r.diff >= 0 ? 'text-pos' : 'text-neg'}`}>
                      {r.diff >= 0 ? 'Ahead by ' : 'Behind by '}
                      {(Math.abs(r.diff) * 100).toFixed(1)} pts
                    </span>
                  )}
                </span>
                {!selected && <ChevronRight className="size-4 text-muted opacity-50 transition group-hover:opacity-100" aria-hidden />}
              </span>
            </>
          );
          const cls = `group -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm transition ${dim(r.key) ? 'opacity-50' : ''}`;
          return (
            <li key={r.key} onMouseEnter={() => setHover(r.key)} onMouseLeave={() => setHover(null)}>
              {selected ? (
                <div className={cls}>{body}</div>
              ) : (
                <Link href={r.href} scroll={false} className={`${cls} hover:bg-surface-2`} aria-label={`${r.name}, ${r.detail}: open details`}>
                  {body}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
