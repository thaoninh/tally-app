'use client';

import { Bookmark, CalendarDays, ChevronDown, Download, Filter, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { removeReportView, saveReportView } from '@/app/actions';
import type { Area } from '@/db/schema';
import { AREA_LABELS, money, shortDate } from '@/lib/format';
import {
  activeFilterCount,
  assignColors,
  REPORT_CHARTS,
  REPORT_GROUPS,
  REPORT_RANGES,
  reportQueryString,
  toCsv,
  type ReportChart,
  type ReportGroup,
  type ReportQuery,
  type ReportRange,
  type SankeyData,
  type Slice,
} from '@/lib/report';
import { layoutSankey, pct } from '@/lib/sankey-layout';
import { MonthlyBars, type MonthBar } from './Charts';
import { buttonClass } from './ui';

const TABS = [
  { key: 'cashflow', label: 'Cash flow' },
  { key: 'spending', label: 'Spending' },
  { key: 'income', label: 'Income' },
] as const;

const CHART_LABELS: Record<ReportChart, string> = { sankey: 'Sankey', pie: 'Pie', bar: 'Bar by month' };

function useGo(query: ReportQuery) {
  const router = useRouter();
  return (change: Partial<ReportQuery>) => router.push(`/reports${reportQueryString(query, change)}`, { scroll: false });
}

function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A button that opens a panel under it; a tap outside or Escape closes it. */
function Popover({ label, icon, badge, children, align = 'left' }: { label: ReactNode; icon?: ReactNode; badge?: number; children: (close: () => void) => ReactNode; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`${buttonClass.secondary} relative px-3 py-2`}>
        {icon}
        {label}
        {badge ? <span className="absolute -right-1 -top-1 size-2.5 rounded-full bg-[var(--series-2)]" aria-label={`${badge} active`} /> : null}
      </button>
      {open && (
        <div
          className={`absolute z-30 mt-2 w-[min(88vw,20rem)] rounded-2xl border border-line bg-surface p-3 shadow-xl ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export type Option = { id: number; name: string; emoji?: string };

function CheckList({ title, options, selected, onChange }: { title: string; options: Option[]; selected: number[]; onChange: (ids: number[]) => void }) {
  if (options.length === 0) return null;
  return (
    <fieldset className="mb-3">
      <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{title}</legend>
      <div className="max-h-40 space-y-0.5 overflow-y-auto pr-1">
        {options.map((o) => (
          <label key={o.id} className="flex items-center gap-2 rounded-lg px-1 py-1 text-sm hover:bg-surface-2">
            <input
              type="checkbox"
              checked={selected.includes(o.id)}
              onChange={(e) => onChange(e.target.checked ? [...selected, o.id] : selected.filter((x) => x !== o.id))}
            />
            <span className="truncate">
              {o.emoji ? `${o.emoji} ` : ''}
              {o.name}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ReportToolbar({
  query,
  accounts,
  categories,
  saved,
}: {
  query: ReportQuery;
  accounts: Option[];
  categories: Option[];
  saved: { id: number; name: string; query: string }[];
}) {
  const go = useGo(query);
  const router = useRouter();
  const [draft, setDraft] = useState({ accounts: query.accounts, categories: query.categories, areas: query.areas, noReport: query.noReport });
  const [from, setFrom] = useState(query.from);
  const [to, setTo] = useState(query.to);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const filters = activeFilterCount(query);
  const areaOptions = (Object.keys(AREA_LABELS) as Area[]).map((a, i) => ({ id: i, name: AREA_LABELS[a], key: a }));
  const isDefault = reportQueryString({ ...query, tab: 'cashflow', chart: REPORT_CHARTS.cashflow[0] }) === '';

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
        <h1 className="text-2xl font-bold tracking-tight">Reports</h1>
        <nav className="flex gap-4" aria-label="Report">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={`/reports${reportQueryString(query, { tab: t.key, chart: REPORT_CHARTS[t.key][0] })}`}
              aria-current={query.tab === t.key ? 'page' : undefined}
              className="whitespace-nowrap border-b-2 border-transparent pb-1 text-base font-semibold text-muted hover:text-ink aria-[current=page]:border-[var(--series-2)] aria-[current=page]:text-[var(--series-2)]"
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!isDefault && (
          <Link href={`/reports${reportQueryString({ ...query, range: 'this_year', accounts: [], categories: [], areas: [], noReport: false, all: false, group: 'category' })}`} className="px-2 text-sm font-semibold text-accent">
            Clear
          </Link>
        )}
        <Popover label={REPORT_RANGES.find((r) => r.key === query.range)!.label} icon={<CalendarDays className="size-4" aria-hidden />} badge={query.range !== 'this_year' ? 1 : 0}>
          {(close) => (
            <div className="space-y-1">
              {REPORT_RANGES.filter((r) => r.key !== 'custom').map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => {
                    close();
                    go({ range: r.key as ReportRange });
                  }}
                  className={`block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface-2 ${query.range === r.key ? 'font-semibold text-accent' : ''}`}
                >
                  {r.label}
                </button>
              ))}
              <div className="border-t border-line pt-2">
                <p className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted">Custom</p>
                <div className="flex items-center gap-1 px-1">
                  <input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-1.5 py-1 text-sm" />
                  <span className="text-muted">–</span>
                  <input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-1.5 py-1 text-sm" />
                </div>
                <button
                  type="button"
                  className={`${buttonClass.primary} mt-2 w-full py-1.5`}
                  onClick={() => {
                    close();
                    go({ range: 'custom', from, to });
                  }}
                >
                  Show these dates
                </button>
              </div>
            </div>
          )}
        </Popover>
        <Popover label="Filters" icon={<Filter className="size-4" aria-hidden />} badge={filters}>
          {(close) => (
            <div>
              <CheckList title="Accounts" options={accounts} selected={draft.accounts} onChange={(ids) => setDraft({ ...draft, accounts: ids })} />
              <CheckList title="Categories" options={categories} selected={draft.categories} onChange={(ids) => setDraft({ ...draft, categories: ids })} />
              <CheckList
                title="Areas"
                options={areaOptions}
                selected={draft.areas.map((a) => areaOptions.find((o) => o.key === a)!.id)}
                onChange={(ids) => setDraft({ ...draft, areas: ids.map((i) => areaOptions[i]!.key) })}
              />
              <label className="mb-3 flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={!draft.noReport} onChange={(e) => setDraft({ ...draft, noReport: !e.target.checked })} />
                <span>
                  Include transactions filled in from a report
                  <span className="block text-xs text-muted">Marked “From report” in Transactions.</span>
                </span>
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={`${buttonClass.secondary} flex-1 py-1.5`}
                  onClick={() => setDraft({ accounts: [], categories: [], areas: [], noReport: false })}
                >
                  Reset
                </button>
                <button
                  type="button"
                  className={`${buttonClass.primary} flex-1 py-1.5`}
                  onClick={() => {
                    close();
                    go(draft);
                  }}
                >
                  Apply
                </button>
              </div>
            </div>
          )}
        </Popover>
        <Popover label="Reports" icon={<ChevronDown className="size-4" aria-hidden />} align="right">
          {(close) =>
            saved.length === 0 ? (
              <p className="p-2 text-sm text-muted">No saved reports yet. Set up a view and press Save.</p>
            ) : (
              <ul className="space-y-0.5">
                {saved.map((s) => (
                  <li key={s.id} className="flex items-center gap-1">
                    <Link href={`/reports${s.query}`} onClick={close} className="min-w-0 flex-1 truncate rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                      {s.name}
                    </Link>
                    <button
                      type="button"
                      aria-label={`Delete ${s.name}`}
                      disabled={busy}
                      className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-neg"
                      onClick={() => start(async () => void (await removeReportView(s.id)))}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )
          }
        </Popover>
        <Popover label="Save" icon={<Bookmark className="size-4" aria-hidden />} align="right">
          {(close) => (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                start(async () => {
                  const result = await saveReportView(name, reportQueryString(query));
                  if (!result.ok) return setError(result.error);
                  setName('');
                  setError(null);
                  close();
                  router.refresh();
                });
              }}
              className="space-y-2"
            >
              <label className="block text-sm font-medium" htmlFor="report-name">
                Name this view
              </label>
              <input
                id="report-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Amex spending this year"
                maxLength={60}
                className="w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
              />
              {error && <p className="text-xs text-neg">{error}</p>}
              <button type="submit" disabled={busy || !name.trim()} className={`${buttonClass.primary} w-full py-1.5`}>
                Save to Reports
              </button>
            </form>
          )}
        </Popover>
      </div>
    </div>
  );
}

/** The chart card's header: dates, chart type, grouping and download. */
export function ChartHeader({ query, csvName, csv, groups = true }: { query: ReportQuery; csvName: string; csv: (string | number)[][]; groups?: boolean }) {
  const go = useGo(query);
  const select = 'rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium';
  return (
    <div className="mb-4 space-y-3 border-b border-line pb-4">
      <h2 className="text-lg font-semibold">
        {shortDate(query.from)}, {query.from.slice(0, 4)} – {shortDate(query.to)}, {query.to.slice(0, 4)}
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <select aria-label="Chart" value={query.chart} onChange={(e) => go({ chart: e.target.value as ReportChart })} className={select}>
          {REPORT_CHARTS[query.tab].map((c) => (
            <option key={c} value={c}>
              {CHART_LABELS[c]}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-2">
          {groups && (
            <select aria-label="Group by" value={query.group} onChange={(e) => go({ group: e.target.value as ReportGroup })} className={select}>
              {REPORT_GROUPS.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
          )}
          <button type="button" aria-label="Download this chart's numbers (CSV)" title="Download this chart's numbers (CSV)" className={`${buttonClass.secondary} px-3 py-2`} onClick={() => download(csvName, toCsv(csv))}>
            <Download className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

const tooltipStyle = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, color: 'var(--ink)', fontSize: 13 };

export function ReportPie({ slices: raw, total, showAllHref, showingAll, canShowAll }: { slices: Slice[]; total: number; showAllHref: string; showingAll: boolean; canShowAll: boolean }) {
  if (raw.length === 0) return <p className="py-16 text-center text-sm text-muted">Nothing in these dates.</p>;
  const slices = assignColors(raw);
  return (
    <div className="@container">
    <div className="grid items-center gap-6 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div className="relative mx-auto aspect-square w-full max-w-[22rem]" role="img" aria-label="Share of the total by group">
        <ResponsiveContainer>
          <PieChart>
            <Pie data={slices} dataKey="cents" nameKey="label" innerRadius="76%" outerRadius="100%" startAngle={90} endAngle={-270} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
              {slices.map((s) => (
                <Cell key={s.key} fill={s.color} />
              ))}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [`${money(Number(v))} (${pct(Number(v), total)})`, String(n)]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="num text-xl font-semibold sm:text-2xl">{money(total)}</p>
            <p className="text-sm text-muted">Total</p>
          </div>
        </div>
      </div>
      <div>
        <ul className="grid grid-cols-1 gap-x-6 gap-y-4 @sm:grid-cols-2">
          {slices.map((s) => (
            <li key={s.key} className="flex min-w-0 gap-2.5">
              <span className="mt-1.5 size-3 shrink-0 rounded-full" style={{ background: s.color }} aria-hidden />
              <span className="min-w-0">
                <span className="block break-words">
                  <span aria-hidden className="mr-1">{s.emoji}</span>
                  {s.label}
                </span>
                <span className="num block font-semibold">
                  {money(s.cents)} ({pct(s.cents, total)})
                </span>
              </span>
            </li>
          ))}
        </ul>
        {canShowAll && (
          <Link href={showAllHref} scroll={false} className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-accent">
            {showingAll ? 'Show fewer' : 'Show all categories'}
            <ChevronDown className={`size-4 ${showingAll ? 'rotate-180' : ''}`} aria-hidden />
          </Link>
        )}
      </div>
    </div>
    </div>
  );
}

export function ReportBars({ data, series }: { data: MonthBar[]; series: { key: string; label: string; colorKey: string; stack?: string }[] }) {
  if (data.length === 0 || series.length === 0) return <p className="py-16 text-center text-sm text-muted">Nothing in these dates.</p>;
  const colored = assignColors(series);
  return (
    <div>
      <MonthlyBars data={data} series={colored.map((s) => ({ key: s.key, label: s.label, color: s.color, stack: s.stack ?? 'all' }))} height={300} />
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {colored.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full" style={{ background: s.color }} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ReportSankey({ data }: { data: SankeyData }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  if (data.links.length === 0) return <p className="py-16 text-center text-sm text-muted">Nothing in these dates.</p>;
  const colors = new Map<number, string>();
  for (const column of new Set(data.nodes.map((n) => n.column))) {
    const ids = data.nodes.map((n, i) => ({ ...n, i })).filter((n) => n.column === column);
    for (const n of assignColors(ids)) colors.set(n.i, n.color);
  }
  const layout = width > 0 ? layoutSankey(data, width) : null;
  const tip = (i: number) => `${data.nodes[i]!.name}: ${money(data.nodes[i]!.cents)} (${pct(data.nodes[i]!.cents, data.basis)})`;

  return (
    <div ref={ref} className="w-full" role="img" aria-label="Where income went: fixed costs, other spending and what was left">
      {layout && (
        <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} className="block overflow-visible" data-testid="sankey">
          {layout.links.map((l) => (
            <path key={`link-${l.index}`} d={l.path} fill="none" stroke={colors.get(l.target)} strokeOpacity={0.28} strokeWidth={Math.max(l.width, 1)}>
              <title>{`${data.nodes[l.source]!.name} → ${data.nodes[l.target]!.name}: ${money(data.links[l.index]!.value)}`}</title>
            </path>
          ))}
          {layout.nodes.map((n) => (
            <g key={`node-${n.index}`}>
              <title>{tip(n.index)}</title>
              <rect x={n.x} y={n.y} width={n.w} height={Math.max(n.h, 1)} rx={2} fill={colors.get(n.index)} />
              <text x={n.labelX} y={n.line1Y} textAnchor={n.anchor} fontSize={layout.font} fill="var(--ink)">
                {n.name}
              </text>
              <text x={n.labelX} y={n.line2Y} textAnchor={n.anchor} fontSize={layout.font} fontWeight={600} fill="var(--ink)" className="num">
                {n.amount}
              </text>
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

export function ClearFilterChip({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-muted hover:text-ink">
      {children}
      <X className="size-3" aria-hidden />
    </Link>
  );
}
