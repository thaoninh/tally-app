import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { money, monthAbbr, shortDate } from '@/lib/format';
import { PANEL_PAGE, type Panel } from '@/lib/agent/panels';

/** The pieces of Tally's pages the agent shows in an answer (bug #35). */

const pct = (fraction: number | null, digits = 1) => (fraction === null ? '—' : `${fraction >= 0 ? '+' : ''}${(fraction * 100).toFixed(digits)}%`);
const tone = (n: number | null) => (n === null || n === 0 ? '' : n > 0 ? 'text-pos' : 'text-neg');
/** Today's move in percent; a move that rounds to zero reads 0.0%, not −0.0%. */
const dayPct = (p: number) => (Math.abs(p) < 0.05 ? '0.0%' : `${p > 0 ? '+' : ''}${p.toFixed(1)}%`);
const signed = (cents: number) => `${cents >= 0 ? '+' : '−'}${money(Math.abs(cents))}`;

function Frame({ title, aside, href, page, children }: { title: string; aside?: ReactNode; href: string; page: string; children: ReactNode }) {
  return (
    <div className="agent-rise mt-3 overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-baseline justify-between gap-3 px-4 pb-1 pt-3 text-xs text-muted">
        <span className="font-medium">{title}</span>
        {aside && <span className="text-right">{aside}</span>}
      </div>
      {children}
      <Link href={href} className="flex min-h-11 items-center justify-center gap-1.5 border-t border-line text-sm font-semibold text-accent hover:bg-surface-2">
        Open {page}
        <ArrowRight className="size-4" aria-hidden />
      </Link>
    </div>
  );
}

const Big = ({ children }: { children: ReactNode }) => <p className="px-4 text-2xl font-bold tracking-tight tabular-nums">{children}</p>;

function Row({ left, right, className = '' }: { left: ReactNode; right: ReactNode; className?: string }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 border-t border-line px-4 py-2 text-sm ${className}`}>
      <span className="min-w-0 break-words">{left}</span>
      <span className="shrink-0 whitespace-nowrap tabular-nums">{right}</span>
    </div>
  );
}

function Bar({ share }: { share: number }) {
  return (
    <div className="mx-4 mb-2 h-2 overflow-hidden rounded bg-surface-2">
      <div className="h-full rounded bg-accent" style={{ width: `${Math.max(2, Math.min(100, share * 100))}%` }} />
    </div>
  );
}

/** A small line chart. Lines share one scale; the second is dashed. */
function Spark({ lines, labels }: { lines: (number[] | null)[]; labels: string[] }) {
  const shown = lines.filter((l): l is number[] => Boolean(l && l.length > 1));
  if (!shown.length) return null;
  const all = shown.flat();
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const W = 320;
  const H = 64;
  const path = (l: number[]) => l.map((v, i) => `${((i / (l.length - 1)) * W).toFixed(1)},${(H - 6 - ((v - min) / span) * (H - 12)).toFixed(1)}`).join(' ');
  return (
    <figure className="px-4 pb-2">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-16 w-full" role="img" aria-label={labels.join(' and ')}>
        {lines.map((l, i) =>
          l && l.length > 1 ? (
            <polyline
              key={i}
              points={path(l)}
              fill="none"
              stroke={i === 0 ? 'var(--accent)' : 'var(--muted)'}
              strokeWidth={i === 0 ? 2.5 : 1.5}
              strokeDasharray={i === 0 ? undefined : '4 4'}
              vectorEffect="non-scaling-stroke"
            />
          ) : null,
        )}
      </svg>
      {labels.length > 1 && (
        <figcaption className="mt-1 flex gap-4 text-xs text-muted">
          {labels.map((label, i) => (
            <span key={label} className="flex items-center gap-1.5">
              <span className={`inline-block h-0.5 w-4 ${i === 0 ? 'bg-accent' : 'border-t border-dashed border-muted'}`} />
              {label}
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}

export function AgentPanel({ panel }: { panel: Panel }) {
  const page = PANEL_PAGE[panel.type];
  switch (panel.type) {
    case 'investments':
      return (
        <Frame title="Investments" aside="Past year" href={panel.href} page={page}>
          <Big>{money(panel.valueCents)}</Big>
          <div className="flex flex-wrap justify-between gap-x-4 px-4 pb-2 text-xs">
            <span className={tone(panel.gainCents)}>
              {panel.gainCents === null ? 'No cost basis' : `${signed(panel.gainCents)} over cost${panel.gainPercent === null ? '' : ` · ${pct(panel.gainPercent)}`}`}
            </span>
            <span className="text-muted">
              Today <span className={tone(panel.dayChangeCents)}>{signed(panel.dayChangeCents)}</span>
            </span>
          </div>
          <Spark lines={[panel.line, panel.benchLine]} labels={[`Your holdings ${pct(panel.yearReturn)}`, `${panel.benchLabel} ${pct(panel.benchReturn)}`]} />
          {panel.top.map((t) => (
            <Row
              key={t.symbol}
              left={
                <>
                  <span className="font-medium">{t.symbol}</span> <span className="text-muted">· {t.name}</span>
                </>
              }
              right={
                <>
                  {money(t.valueCents)}
                  {t.changePercent !== null && <span className={`ml-2 text-xs ${Math.abs(t.changePercent) < 0.05 ? 'text-muted' : tone(t.changePercent)}`}>{dayPct(t.changePercent)}</span>}
                </>
              }
            />
          ))}
        </Frame>
      );
    case 'cashflow': {
      const top = panel.categories[0]?.cents ?? 0;
      return (
        <Frame title={`Spending · ${panel.label}`} aside={panel.usualSpendingCents !== null ? `Usual month ${money(panel.usualSpendingCents)}` : undefined} href={panel.href} page={page}>
          <Big>{money(panel.spendingCents)}</Big>
          <div className="flex flex-wrap justify-between gap-x-4 px-4 pb-2 text-xs text-muted">
            <span>In {money(panel.incomeCents)}</span>
            <span>
              Left over <span className={tone(panel.leftOverCents)}>{signed(panel.leftOverCents)}</span>
            </span>
          </div>
          {panel.categories.map((c) => (
            <div key={c.name}>
              <Row left={c.name} right={money(c.cents)} className="border-t-0 pb-1" />
              <Bar share={top ? c.cents / top : 0} />
            </div>
          ))}
        </Frame>
      );
    }
    case 'week': {
      const top = Math.max(1, ...panel.categories.map((c) => Math.max(c.cents, c.usualCents)));
      return (
        <Frame title={`Last 7 days · ${shortDate(panel.from)} – ${shortDate(panel.to)}`} aside={`Usual week ${money(panel.usualCents)}`} href={panel.href} page={page}>
          <Big>{money(panel.spentCents)}</Big>
          <p className="px-4 pb-2 text-xs text-muted">Income {money(panel.incomeCents)}</p>
          {panel.categories.map((c) => (
            <div key={c.name}>
              <Row left={c.name} right={<>{money(c.cents)} <span className="text-xs text-muted">/ {money(c.usualCents)}</span></>} className="border-t-0 pb-1" />
              <Bar share={c.cents / top} />
            </div>
          ))}
          {panel.biggest.map((b) => (
            <Row key={`${b.name}${b.date}`} left={<>{b.name} <span className="text-muted">· {shortDate(b.date)}</span></>} right={money(b.cents)} />
          ))}
        </Frame>
      );
    }
    case 'upcoming':
      return (
        <Frame title={`Next ${panel.days} days`} aside={`Out ${money(panel.outCents)}${panel.inCents ? ` · In ${money(panel.inCents)}` : ''}`} href={panel.href} page={page}>
          {panel.rows.length === 0 && <p className="px-4 pb-3 text-sm text-muted">Nothing expected.</p>}
          {panel.rows.map((r, i) => (
            <Row
              key={`${r.date}${r.label}${i}`}
              left={<>{shortDate(r.date)} <span className="text-muted">·</span> {r.label}</>}
              right={<span className={r.amountCents > 0 ? 'text-pos' : ''}>{r.approximate ? '~' : ''}{money(Math.abs(r.amountCents))}</span>}
            />
          ))}
        </Frame>
      );
    case 'networth':
      return (
        <Frame title="Net worth" aside={panel.line.length > 1 ? `Since ${monthAbbr(panel.line[0]!.month)}` : undefined} href={panel.href} page={page}>
          <Big>{money(panel.netWorthCents)}</Big>
          <Spark lines={[panel.line.map((p) => p.cents)]} labels={['Net worth']} />
          <Row left="Assets" right={money(panel.assetsCents)} />
          <Row left="Liabilities" right={<span className="text-neg">{money(Math.abs(panel.debtsCents))}</span>} />
        </Frame>
      );
    case 'transactions':
      return (
        <Frame title={panel.title} aside={`${panel.count >= 100 ? '100+' : panel.count} found`} href={panel.href} page={page}>
          {panel.rows.length === 0 && <p className="px-4 pb-3 text-sm text-muted">No matches.</p>}
          {panel.rows.map((r) => (
            <Row
              key={r.id}
              left={
                <>
                  {r.name}
                  <span className="block text-xs text-muted">
                    {shortDate(r.date)} · {r.category ?? 'No category'} · {r.account}
                  </span>
                </>
              }
              right={<span className={r.amountCents > 0 ? 'text-pos' : ''}>{money(Math.abs(r.amountCents))}</span>}
            />
          ))}
        </Frame>
      );
    case 'income':
      return (
        <Frame title={`Income · ${panel.monthLabel} so far`} href={panel.href} page={page}>
          <Big>{money(panel.monthCents)}</Big>
          <div className="pb-1" />
          {panel.sources.map((s) => (
            <Row key={s.name} left={<>{s.name}<span className="block text-xs text-muted">{s.frequency}{s.next ? ` · next ${shortDate(s.next)}` : ''}</span></>} right={money(s.amountCents)} />
          ))}
        </Frame>
      );
    case 'mortgages':
      return (
        <Frame title="Mortgages" aside={`${money(panel.rows.reduce((s, r) => s + r.balanceCents, 0))} left`} href={panel.href} page={page}>
          {panel.rows.map((r) => (
            <Row
              key={r.name}
              left={<>{r.name}<span className="block text-xs text-muted">{r.ratePercent}% · {money(r.paymentCents)}/mo · next {shortDate(r.nextPayment)}{r.payoff ? ` · paid off ${shortDate(r.payoff)}` : ''}</span></>}
              right={money(r.balanceCents)}
            />
          ))}
        </Frame>
      );
    case 'connections':
      return (
        <Frame title="Connections" href={panel.href} page={page}>
          {panel.rows.map((r) => (
            <Row key={r.name} left={r.name} right={<span className={r.ok ? 'text-muted' : 'font-medium text-warn'}>{r.ok ? `Updated ${r.updated ?? 'never'}` : 'Needs attention'}</span>} />
          ))}
        </Frame>
      );
    case 'forecast':
      return (
        <Frame title="Forecast starting point" aside={`Average of ${panel.months} month${panel.months === 1 ? '' : 's'}`} href={panel.href} page={page}>
          <Big>
            <span className={tone(panel.savedCents)}>{signed(panel.savedCents)}</span>
            <span className="text-sm font-medium text-muted"> a month</span>
          </Big>
          <div className="pb-1" />
          <Row left="Income a month" right={money(panel.incomeCents)} />
          <Row left="Spending a month" right={money(panel.spendingCents)} />
          <Row left="Net worth today" right={money(panel.netWorthCents)} />
        </Frame>
      );
  }
}
