'use client';

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  ComposedChart,
  Line,
  Pie,
  ReferenceLine,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { minMaxTicks, seriesSummary } from '@/lib/chart';
import { heroMoney, money, moneyCompact, monthAbbr, monthLabel, monthTick, shortDate } from '@/lib/format';

const tooltipStyle = {
  background: 'var(--surface)',
  border: '1px solid var(--line)',
  borderRadius: 12,
  color: 'var(--ink)',
  fontSize: 13,
};

export function NetWorthChart({ points, onColor = false }: { points: { month: string; cents: number }[]; onColor?: boolean }) {
  if (points.length < 2) return null;
  const stroke = onColor ? '#ffffff' : 'var(--accent)';
  const tickFill = onColor ? 'rgba(255,255,255,0.85)' : 'var(--muted)';
  const summary = seriesSummary(points.map((p) => ({ label: monthLabel(p.month), value: p.cents })), heroMoney);
  return (
    <div className="h-40 w-full" role="img" aria-label={`Net worth by month, ${summary}`}>
      <ResponsiveContainer>
        <AreaChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="nw" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity={0.35} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis dataKey="month" tickFormatter={monthAbbr} tickLine={false} axisLine={false} tick={{ fill: tickFill, fontSize: 11 }} interval="preserveStartEnd" />
          {/* Only the low and the high, so the line's range is readable without a grid. */}
          <YAxis
            orientation="right"
            domain={['dataMin', 'dataMax']}
            ticks={minMaxTicks(points.map((p) => p.cents))}
            tickFormatter={(v) => moneyCompact(Number(v))}
            tickLine={false}
            axisLine={false}
            width={48}
            tick={{ fill: tickFill, fontSize: 11 }}
          />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={(m) => monthLabel(String(m))} formatter={(v) => [money(Number(v)), 'Net worth']} />
          <Area type="monotone" dataKey="cents" stroke={stroke} strokeWidth={2.5} fill="url(#nw)" isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export type MonthBar = { month: string; [series: string]: number | string };

export type LegendItem = { key: string; label: string; color: string; mark?: 'box' | 'dot' | 'line' };

/**
 * A chart's key: each series' color in the same shape as its mark (a box for bars, a line for a line),
 * so it's clear which is which. MonthlyBars and CashFlowChart draw it themselves with `legend`.
 */
export function ChartLegend({ items, className = '' }: { items: LegendItem[]; className?: string }) {
  return (
    <ul className={`mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted ${className}`}>
      {items.map((i) => (
        <li key={i.key} className="flex items-center gap-1.5">
          {i.mark === 'line' ? (
            <span className="h-0.5 w-4 rounded" style={{ background: i.color }} aria-hidden />
          ) : (
            <span className={`size-2.5 ${i.mark === 'dot' ? 'rounded-full' : 'rounded-sm'}`} style={{ background: i.color }} aria-hidden />
          )}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

export function MonthlyBars({
  data,
  series,
  height = 260,
  legend = false,
}: {
  data: MonthBar[];
  series: { key: string; label: string; color: string; stack: string }[];
  height?: number;
  /** Draw the key under the chart (ChartLegend). */
  legend?: boolean;
}) {
  return (
    <div>
      <div style={{ height }} className="w-full" role="img" aria-label={`By month: ${series.map((s) => s.label).join(', ')}`}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 4 }} barGap={2}>
            <XAxis dataKey="month" tickFormatter={monthTick(data.map((d) => d.month))} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
            <YAxis tickFormatter={(v) => moneyCompact(Number(v))} tickLine={false} axisLine={false} width={52} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
            <Tooltip
              contentStyle={tooltipStyle}
              cursor={{ fill: 'var(--surface-2)' }}
              labelFormatter={(m) => monthLabel(String(m))}
              formatter={(v, name) => [money(Number(v)), series.find((s) => s.key === name)?.label ?? String(name)]}
            />
            {series.map((s, i) => {
              const last = series.filter((x) => x.stack === s.stack).at(-1)?.key === s.key;
              return (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  stackId={s.stack}
                  fill={s.color}
                  radius={last ? [4, 4, 0, 0] : 0}
                  maxBarSize={22}
                  isAnimationActive={false}
                  opacity={s.stack === 'out' ? 0.75 : 1}
                  name={s.key}
                  data-index={i}
                />
              );
            })}
          </BarChart>
        </ResponsiveContainer>
      </div>
      {legend && <ChartLegend items={series.map((s) => ({ key: s.key, label: s.label, color: s.color }))} />}
    </div>
  );
}

/**
 * Income stacked above zero, spending stacked below it, and a line for what was left over each month.
 * Spending series are given as positive numbers and drawn downward.
 */
export function CashFlowChart({
  data,
  series,
  height = 300,
  legend = false,
}: {
  data: MonthBar[];
  series: { key: string; label: string; color: string; stack: 'in' | 'out' }[];
  height?: number;
  /** Draw the key under the chart, the Left over line included (ChartLegend). */
  legend?: boolean;
}) {
  const rows = data.map((d) => {
    const row: Record<string, number | string> = { month: d.month };
    let net = 0;
    for (const s of series) {
      const v = Number(d[s.key] ?? 0);
      row[s.key] = s.stack === 'out' ? -v : v;
      net += s.stack === 'out' ? -v : v;
    }
    row.net = net;
    return row;
  });
  const label = (key: string) => (key === 'net' ? 'Left over' : (series.find((s) => s.key === key)?.label ?? key));
  return (
    <div>
      <div style={{ height }} className="w-full" role="img" aria-label="Income above, spending below, and the monthly net as a line">
        <ResponsiveContainer>
          <ComposedChart data={rows} stackOffset="sign" margin={{ top: 8, right: 4, bottom: 0, left: 4 }}>
            <XAxis dataKey="month" tickFormatter={monthAbbr} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
            <YAxis tickFormatter={(v) => moneyCompact(Number(v))} tickLine={false} axisLine={false} width={56} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
            <ReferenceLine y={0} stroke="var(--line)" />
            <Tooltip
              contentStyle={tooltipStyle}
              cursor={{ fill: 'var(--surface-2)' }}
              labelFormatter={(m) => monthLabel(String(m))}
              formatter={(v, name) => [money(Math.abs(Number(v)) * (name === 'net' ? Math.sign(Number(v)) : 1)), label(String(name))]}
              itemSorter={(item) => (item.dataKey === 'net' ? -1 : 0)}
            />
            {series.map((s) => (
              <Bar key={s.key} dataKey={s.key} stackId="flow" fill={s.color} maxBarSize={26} isAnimationActive={false} name={s.key} />
            ))}
            <Line
              dataKey="net"
              name="net"
              type="monotone"
              stroke="var(--ink)"
              strokeWidth={2.5}
              dot={{ r: 3.5, fill: 'var(--surface)', stroke: 'var(--ink)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {legend && (
        <ChartLegend
          items={[
            ...series.map((s) => ({ key: s.key, label: `${s.label} ${s.stack === 'in' ? '↑' : '↓'}`, color: s.color })),
            { key: 'net', label: 'Left over (line)', color: 'var(--ink)', mark: 'line' as const },
          ]}
        />
      )}
    </div>
  );
}

export function Donut({ items }: { items: { name: string; cents: number; color: string }[] }) {
  return (
    <div className="h-44 w-44 shrink-0" role="img" aria-label="Breakdown">
      <ResponsiveContainer>
        <PieChart>
          <Pie data={items} dataKey="cents" nameKey="name" innerRadius="62%" outerRadius="100%" paddingAngle={1.5} stroke="none" isAnimationActive={false}>
            {items.map((item) => (
              <Cell key={item.name} fill={item.color} />
            ))}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [money(Number(v)), String(n)]} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Daily closes for one ticker (e.g. the last year), green when it ended higher, red when lower. */
export function PriceChart({ points, label }: { points: { date: string; close: number }[]; label: string }) {
  if (points.length < 2) return null;
  const up = points.at(-1)!.close >= points[0]!.close;
  const stroke = up ? 'var(--pos)' : 'var(--neg)';
  const usd = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const summary = seriesSummary(points.map((p) => ({ label: shortDate(p.date), value: p.close })), usd);
  return (
    <div className="h-40 w-full" role="img" aria-label={`${label}, ${summary}`}>
      <ResponsiveContainer>
        <AreaChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="price-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity={0.25} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis dataKey="date" tickFormatter={(d) => monthAbbr(String(d).slice(0, 7))} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} minTickGap={40} />
          <YAxis
            orientation="right"
            domain={['dataMin', 'dataMax']}
            ticks={minMaxTicks(points.map((p) => p.close))}
            tickFormatter={(v) => usd(Number(v))}
            tickLine={false}
            axisLine={false}
            width={64}
            tick={{ fill: 'var(--muted)', fontSize: 11 }}
          />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={(d) => shortDate(String(d))} formatter={(v) => [usd(Number(v)), 'Close']} />
          <Area type="monotone" dataKey="close" stroke={stroke} strokeWidth={2} fill="url(#price-fill)" isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
