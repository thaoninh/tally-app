'use client';

import { Plus, Save, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition, type ReactNode } from 'react';
import { Area, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { saveForecast } from '@/app/actions';
import { DEFAULT_PLAN, runForecast, type ForecastEvent, type ForecastPlan, type ForecastStart } from '@/lib/forecast';
import { money, moneyCompact } from '@/lib/format';
import { buttonClass } from './ui';

const field = 'w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-base outline-none focus:border-accent sm:text-sm';
const COLORS = { invest: '#6366f1', cash: '#10b981', home: '#0ea5e9', debt: '#f43f5e', net: 'var(--ink)' };

const toCents = (text: string): number | null => {
  const clean = text.replace(/[$,\s]/g, '');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
const dollars = (c: number | null) => (c === null ? '' : String(Math.round(c / 100)));

const PRESETS: { label: string; kind: ForecastEvent['kind']; amount: number; emoji: string }[] = [
  { label: 'Buy a home (down payment)', kind: 'once', amount: -100_000, emoji: '🏡' },
  { label: 'New car', kind: 'once', amount: -40_000, emoji: '🚗' },
  { label: 'Childcare', kind: 'monthly', amount: -1_500, emoji: '👶' },
  { label: 'College', kind: 'monthly', amount: -2_500, emoji: '🎓' },
  { label: 'New rental income', kind: 'monthly', amount: 2_000, emoji: '🏘️' },
  { label: 'Inheritance or bonus', kind: 'once', amount: 50_000, emoji: '🎁' },
];

function Num({ label, value, onChange, suffix, hint }: { label: string; value: number | null; onChange: (v: number | null) => void; suffix?: string; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      <span className="relative block">
        <input
          inputMode="decimal"
          className={`${field} ${suffix ? 'pr-8' : ''}`}
          value={value ?? ''}
          onChange={(e) => {
            const t = e.target.value.trim();
            const n = Number(t);
            onChange(t === '' ? null : Number.isFinite(n) ? n : value);
          }}
        />
        {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">{suffix}</span>}
      </span>
      {hint && <span className="mt-0.5 block text-[11px] text-muted">{hint}</span>}
    </label>
  );
}

function MoneyInput({ label, cents, average, onChange }: { label: string; cents: number | null; average: number; onChange: (c: number | null) => void }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      <input inputMode="decimal" className={field} value={dollars(cents)} placeholder={dollars(average)} onChange={(e) => onChange(toCents(e.target.value))} />
      <span className="mt-0.5 block text-[11px] text-muted">{cents === null ? 'Recent average' : `Recent average ${money(average)}`}</span>
    </label>
  );
}

function Stat({ label, value, note, tint }: { label: string; value: ReactNode; note?: ReactNode; tint: string }) {
  return (
    <div className={`rounded-2xl bg-gradient-to-br p-4 ${tint}`}>
      <p className="text-xs font-semibold opacity-80">{label}</p>
      <p className="num mt-1 whitespace-nowrap text-xl font-bold text-ink sm:text-2xl">{value}</p>
      {note && <p className="mt-0.5 text-[11px] text-muted">{note}</p>}
    </div>
  );
}

export function Forecast({ start, saved, averagedMonths }: { start: ForecastStart; saved: ForecastPlan; averagedMonths: number }) {
  const router = useRouter();
  const [plan, setPlan] = useState<ForecastPlan>(saved);
  const [pending, startSave] = useTransition();
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [draft, setDraft] = useState({ label: '', year: String(Number(start.month.slice(0, 4)) + 1), kind: 'once' as ForecastEvent['kind'], direction: 'out', amount: '', endYear: '' });
  const set = <K extends keyof ForecastPlan>(k: K, v: ForecastPlan[K]) => setPlan((p) => ({ ...p, [k]: v }));
  const dirty = JSON.stringify(plan) !== JSON.stringify(saved);

  const result = useMemo(() => runForecast(start, plan), [start, plan]);
  const startYear = Number(start.month.slice(0, 4));
  const nowNet = start.cashCents + start.investCents + start.realEstateCents - start.otherDebtCents - start.mortgages.reduce((s, m) => s + m.balanceCents, 0);
  const last = result.years.at(-1)!;
  const atRetire = result.retireYear === null ? null : result.years.find((y) => y.year === result.retireYear);
  const chart = [
    { year: startYear - 1, invest: start.investCents, cash: Math.max(0, start.cashCents), home: start.realEstateCents, debt: -(start.otherDebtCents + start.mortgages.reduce((s, m) => s + m.balanceCents, 0)), net: nowNet },
    ...result.years.map((y) => ({ year: y.year, invest: y.investCents, cash: Math.max(0, y.cashCents), home: y.realEstateCents, debt: -y.debtCents, net: y.netWorthCents })),
  ];
  const names: Record<string, string> = { invest: 'Investments', cash: 'Cash', home: 'Real estate', debt: 'Debt', net: 'Net worth' };

  const addEvent = (e: Omit<ForecastEvent, 'id'>) => set('events', [...plan.events, { ...e, id: Math.random().toString(36).slice(2, 10) }].sort((a, b) => a.year - b.year));
  const save = () =>
    startSave(async () => {
      const r = await saveForecast(plan);
      setNote(r.ok ? { text: 'Saved', error: false } : { text: r.error, error: true });
      if (r.ok) router.refresh();
    });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-3">
        <Stat label="Net worth today" value={money(nowNet)} tint="from-slate-500/10 to-transparent text-slate-600 dark:text-slate-300" />
        <Stat
          label={atRetire ? `At retirement (${atRetire.year})` : 'Retirement'}
          value={atRetire ? moneyCompact(atRetire.netWorthCents) : '—'}
          note={atRetire ? `Age ${plan.retireAge}` : 'Enter your age below'}
          tint="from-violet-500/15 to-transparent text-violet-600 dark:text-violet-300"
        />
        <Stat label={`In ${plan.years} years (${last.year})`} value={moneyCompact(last.netWorthCents)} note={last.age !== null ? `Age ${last.age}` : undefined} tint="from-indigo-500/15 to-transparent text-indigo-600 dark:text-indigo-300" />
        <Stat
          label="Savings last"
          value={result.runsOutYear ? `Until ${result.runsOutYear}` : 'Through the plan'}
          note={result.runsOutYear ? 'Spending more than comes in' : `Investments ${moneyCompact(last.investCents)} at the end`}
          tint={result.runsOutYear ? 'from-rose-500/15 to-transparent text-rose-600 dark:text-rose-300' : 'from-emerald-500/15 to-transparent text-emerald-600 dark:text-emerald-300'}
        />
      </div>

      <section className="card p-4 sm:p-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Projected net worth</h2>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            {(['invest', 'cash', 'home', 'debt'] as const).map((k) => (
              <li key={k} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm" style={{ background: COLORS[k] }} aria-hidden />
                {names[k]}
              </li>
            ))}
            <li className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded bg-ink" aria-hidden />
              Net worth
            </li>
          </ul>
        </div>
        <div className="h-72 w-full sm:h-80" role="img" aria-label="Projected net worth by year">
          <ResponsiveContainer>
            <ComposedChart data={chart} stackOffset="sign" margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
              <XAxis dataKey="year" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} minTickGap={24} />
              <YAxis tickFormatter={(v) => moneyCompact(Number(v))} tickLine={false} axisLine={false} width={60} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
              <ReferenceLine y={0} stroke="var(--line)" />
              {result.retireYear && <ReferenceLine x={result.retireYear} stroke="#8b5cf6" strokeDasharray="4 4" label={{ value: 'Retire', fill: '#8b5cf6', fontSize: 11, position: 'insideTopLeft' }} />}
              {plan.events.map((e) => (
                <ReferenceLine key={e.id} x={e.year} stroke="#f59e0b" strokeOpacity={0.5} strokeDasharray="2 4" />
              ))}
              <Tooltip
                contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, color: 'var(--ink)', fontSize: 13 }}
                formatter={(v, k) => [money(Number(v)), names[String(k)] ?? String(k)]}
                labelFormatter={(y) => {
                  const row = result.years.find((r) => r.year === Number(y));
                  return `${y}${row?.age != null ? ` · age ${row.age}` : ''}`;
                }}
              />
              {(['invest', 'cash', 'home', 'debt'] as const).map((k) => (
                <Area key={k} dataKey={k} name={k} stackId="w" type="monotone" stroke={COLORS[k]} fill={COLORS[k]} fillOpacity={0.55} strokeWidth={0} isAnimationActive={false} />
              ))}
              <Line dataKey="net" name="net" type="monotone" stroke={COLORS.net} strokeWidth={2.5} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        {result.payoffs.length > 0 && (
          <p className="mt-2 text-xs text-muted">
            🎉 Paid off: {result.payoffs.map((p) => `${p.name} in ${p.year}`).join(', ')}. Their payments stop after that.
          </p>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-4 sm:p-5">
          <h2 className="mb-3 font-semibold">Assumptions</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Num label="Your age" value={plan.currentAge} onChange={(v) => set('currentAge', v === null ? null : Math.round(v))} />
            <Num label="Retire at age" value={plan.retireAge} onChange={(v) => set('retireAge', Math.round(v ?? DEFAULT_PLAN.retireAge))} />
            <Num label="Years to show" value={plan.years} onChange={(v) => set('years', Math.min(80, Math.max(1, Math.round(v ?? 30))))} />
            <Num label="Investment return" suffix="%" value={plan.investReturnPct} onChange={(v) => set('investReturnPct', v ?? 0)} hint="Per year, before inflation" />
            <Num label="Home values grow" suffix="%" value={plan.homeGrowthPct} onChange={(v) => set('homeGrowthPct', v ?? 0)} />
            <Num label="Yearly raise" suffix="%" value={plan.raisePct} onChange={(v) => set('raisePct', v ?? 0)} />
            <Num label="Spending rises" suffix="%" value={plan.inflationPct} onChange={(v) => set('inflationPct', v ?? 0)} />
            <Num label="Retirement spending" suffix="%" value={plan.retireSpendingPct} onChange={(v) => set('retireSpendingPct', v ?? 100)} hint="Of what you spend now" />
          </div>
          <h3 className="mb-2 mt-4 text-sm font-semibold">Each month</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <MoneyInput label="Job income" cents={plan.jobIncomeCents} average={start.jobIncomeCents} onChange={(c) => set('jobIncomeCents', c)} />
            <MoneyInput label="Other income" cents={plan.otherIncomeCents} average={start.otherIncomeCents} onChange={(c) => set('otherIncomeCents', c)} />
            <MoneyInput label="Spending" cents={plan.spendingCents} average={start.spendingCents} onChange={(c) => set('spendingCents', c)} />
          </div>
          <p className="mt-2 text-[11px] text-muted">
            Averages are from your last {averagedMonths} month{averagedMonths === 1 ? '' : 's'}. Other income (rent, card benefits)
            continues in retirement; job income stops. What's left over each month is invested.
          </p>
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="mb-3 font-semibold">Life events</h2>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-xs font-medium hover:border-accent"
                onClick={() => setDraft((d) => ({ ...d, label: `${p.emoji} ${p.label}`, kind: p.kind, direction: p.amount < 0 ? 'out' : 'in', amount: String(Math.abs(p.amount)) }))}
              >
                {p.emoji} {p.label}
              </button>
            ))}
          </div>
          <form
            className="grid grid-cols-2 gap-2 sm:grid-cols-6"
            onSubmit={(e) => {
              e.preventDefault();
              const amount = toCents(draft.amount);
              if (!draft.label.trim() || amount === null || !Number(draft.year)) return setNote({ text: 'Give the event a name, a year and an amount', error: true });
              addEvent({
                label: draft.label.trim(),
                year: Number(draft.year),
                kind: draft.kind,
                amountCents: draft.direction === 'out' ? -Math.abs(amount) : Math.abs(amount),
                endYear: draft.kind === 'monthly' && Number(draft.endYear) ? Number(draft.endYear) : null,
              });
              setNote(null);
              setDraft((d) => ({ ...d, label: '', amount: '', endYear: '' }));
            }}
          >
            <input className={`${field} col-span-2 sm:col-span-6`} placeholder="What happens" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            <select className={`${field} sm:col-span-2`} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as ForecastEvent['kind'] })}>
              <option value="once">One time</option>
              <option value="monthly">Every month</option>
            </select>
            <select className={`${field} sm:col-span-2`} value={draft.direction} onChange={(e) => setDraft({ ...draft, direction: e.target.value })}>
              <option value="out">Money out</option>
              <option value="in">Money in</option>
            </select>
            <input className={`${field} sm:col-span-2`} inputMode="decimal" placeholder="Amount" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
            <input className={`${field} sm:col-span-2`} inputMode="numeric" placeholder="Year" aria-label="Year" value={draft.year} onChange={(e) => setDraft({ ...draft, year: e.target.value })} />
            {draft.kind === 'monthly' && (
              <input className={`${field} sm:col-span-2`} inputMode="numeric" placeholder="Until year (optional)" aria-label="Until year" value={draft.endYear} onChange={(e) => setDraft({ ...draft, endYear: e.target.value })} />
            )}
            <button className={`${buttonClass.secondary} col-span-2 sm:col-span-2`}>
              <Plus className="size-4" aria-hidden /> Add
            </button>
          </form>
          {plan.events.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Add a home purchase, a car, kids, a new rental, an inheritance… to see how it changes things.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {plan.events.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{e.label}</span>
                    <span className="text-xs text-muted">
                      {e.kind === 'once' ? e.year : `${e.year}${e.endYear ? `–${e.endYear}` : ' on'}, monthly`}
                    </span>
                  </span>
                  <span className="flex items-center gap-1">
                    <span className={`num font-semibold ${e.amountCents < 0 ? 'text-neg' : 'text-pos'}`}>
                      {e.amountCents < 0 ? '−' : '+'}
                      {money(Math.abs(e.amountCents))}
                      {e.kind === 'monthly' ? '/mo' : ''}
                    </span>
                    <button type="button" aria-label={`Remove ${e.label}`} className="rounded-lg p-1.5 text-muted hover:bg-surface-2" onClick={() => set('events', plan.events.filter((x) => x.id !== e.id))}>
                      <Trash2 className="size-4" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card overflow-x-auto p-4 sm:p-5">
        <h2 className="mb-3 font-semibold">Milestones</h2>
        <table className="w-full min-w-[520px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1 font-medium">Year</th>
              <th className="py-1 text-right font-medium">Income</th>
              <th className="py-1 text-right font-medium">Spending</th>
              <th className="py-1 text-right font-medium">Investments</th>
              <th className="py-1 text-right font-medium">Debt</th>
              <th className="py-1 text-right font-medium">Net worth</th>
            </tr>
          </thead>
          <tbody className="num divide-y divide-line">
            {result.years
              .filter((y, i) => i === 0 || (y.year - startYear) % 5 === 4 || y.year === result.retireYear || i === result.years.length - 1)
              .map((y) => (
                <tr key={y.year} className={y.year === result.retireYear ? 'bg-violet-500/10' : ''}>
                  <td className="py-1.5">
                    {y.year}
                    {y.age !== null && <span className="text-muted"> · {y.age}</span>}
                    {y.year === result.retireYear && <span className="ml-1 text-xs text-violet-600 dark:text-violet-300">retire</span>}
                  </td>
                  <td className="py-1.5 text-right text-pos">{moneyCompact(y.incomeCents)}</td>
                  <td className="py-1.5 text-right text-neg">{moneyCompact(y.spendingCents)}</td>
                  <td className="py-1.5 text-right">{moneyCompact(y.investCents)}</td>
                  <td className="py-1.5 text-right">{moneyCompact(y.debtCents)}</td>
                  <td className="py-1.5 text-right font-semibold">{moneyCompact(y.netWorthCents)}</td>
                </tr>
              ))}
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-muted">A simple projection from your own assumptions, not financial advice. Amounts are in future dollars; taxes aren't modeled.</p>
      </section>

      <div className={`pb-safe z-10 flex items-center justify-end gap-2 ${dirty ? 'sticky bottom-20 lg:bottom-4' : ''}`}>
        {note && <span className={`rounded-lg bg-surface px-2 py-1 text-sm ${note.error ? 'text-neg' : 'text-pos'}`}>{note.text}</span>}
        <button type="button" className={buttonClass.ghost} onClick={() => setPlan(DEFAULT_PLAN)}>
          Reset
        </button>
        <button type="button" className={`${buttonClass.primary} shadow-lg`} disabled={!dirty || pending} onClick={save}>
          <Save className="size-4" aria-hidden /> {pending ? 'Saving…' : dirty ? 'Save plan' : 'Saved'}
        </button>
      </div>
    </div>
  );
}
