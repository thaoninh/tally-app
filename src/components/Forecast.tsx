'use client';

import { offline } from '@/lib/friendly-error';
import { ChevronRight, Plus, RotateCcw, Save, Trash2, TriangleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { Area, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { saveForecast, undoForecastSave } from '@/app/actions-forecast';
import {
  DEFAULT_PLAN,
  MONTHLY_MAX_CENTS,
  monthlyAverageCaption,
  planChanges,
  planWarnings,
  readDollars,
  readEventDraft,
  readPlanNumber,
  runForecast,
  type AveragedMonths,
  type EventDraft,
  type ForecastEvent,
  type ForecastPlan,
  type ForecastStart,
  type PLAN_LIMITS,
} from '@/lib/forecast';
import { money, moneyCompact } from '@/lib/format';
import { savingsLastLabel } from '@/lib/forecast-labels';
import { snapTail } from '@/lib/scroll-edges';
import { useConfirm, useToast } from './Feedback';
import { scrollRowRight } from './ScrollRow';
import { buttonClass, ScrollRow } from './ui';

const field = 'w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-base outline-none focus:border-accent aria-invalid:border-neg sm:text-sm';
/** Milestones' Year column: stays put on the left (opaque, above the other columns), carrying the
 * card's side padding on phones. Its width is set by the table's <colgroup> (`table-fixed`), so no
 * row can widen it: "retire" goes on its own line (QA 2026-12-18 F3: with an age in it the column grew
 * to 128px while the snap assumed 104px, so figures rested half under it). */
const yearCol = 'sticky-col sticky left-0 z-[2] overflow-hidden whitespace-nowrap pl-4 pr-3 sm:pl-0';
/** Milestones' column widths: the Year column, then five equal ones (snap points are every column). */
const YEAR_COL = '7rem';
const MONEY_COL = '5.5rem';
const MONEY_COLS = 5;
const COLORS = { invest: '#6366f1', cash: '#10b981', home: '#0ea5e9', debt: '#f43f5e', net: 'var(--ink)' };

type NumberKey = keyof typeof PLAN_LIMITS;
type MoneyKey = 'jobIncomeCents' | 'otherIncomeCents' | 'spendingCents';
/** Whole dollars and cents as typed, e.g. 425050 → "4250.50", 500000 → "5000". */
const dollarsText = (c: number | null) => (c === null ? '' : c % 100 === 0 ? String(c / 100) : `${Math.trunc(c / 100)}.${String(Math.abs(c % 100)).padStart(2, '0')}`);

const PRESETS: { label: string; kind: ForecastEvent['kind']; amount: number; emoji: string }[] = [
  { label: 'Buy a home (down payment)', kind: 'once', amount: -100_000, emoji: '🏡' },
  { label: 'New car', kind: 'once', amount: -40_000, emoji: '🚗' },
  { label: 'Childcare', kind: 'monthly', amount: -1_500, emoji: '👶' },
  { label: 'College', kind: 'monthly', amount: -2_500, emoji: '🎓' },
  { label: 'New rental income', kind: 'monthly', amount: 2_000, emoji: '🏘️' },
  { label: 'Inheritance or bonus', kind: 'once', amount: 50_000, emoji: '🎁' },
];

/**
 * A number field that keeps what's typed ("7." while typing 7.1) and only hands a number up once it
 * reads and is inside PLAN_LIMITS; otherwise it shows why under the field.
 */
function Num({ name, label, value, onChange, onError, error, suffix, hint }: {
  name: NumberKey;
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  onError: (name: string, error: string | null) => void;
  error?: string;
  suffix?: string;
  hint?: string;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      <span className="relative block">
        <input
          inputMode="decimal"
          className={`${field} ${suffix ? 'pr-8' : ''}`}
          value={text}
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setText(e.target.value);
            const r = readPlanNumber(name, e.target.value);
            onError(name, r.error);
            if (!r.error) onChange(r.value);
          }}
        />
        {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">{suffix}</span>}
      </span>
      {error ? <span className="mt-0.5 block text-[11px] font-medium text-neg">{error}</span> : hint && <span className="mt-0.5 block text-[11px] text-muted">{hint}</span>}
    </label>
  );
}

function MoneyInput({ name, label, cents, average, averaged, onChange, onError, error }: {
  name: MoneyKey;
  label: string;
  cents: number | null;
  /** The starting figure the forecast uses while the field is blank (shown rounded, in gray). */
  average: number;
  /** The months `average` covers (the Forecast's starting figures). */
  averaged: AveragedMonths;
  onChange: (c: number | null) => void;
  onError: (name: string, error: string | null) => void;
  error?: string;
}) {
  const [text, setText] = useState(dollarsText(cents));
  const captionId = useId();
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      <input
        inputMode="decimal"
        className={field}
        value={text}
        placeholder={dollarsText(Math.round(average / 100) * 100)}
        aria-describedby={captionId}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          setText(e.target.value);
          const t = e.target.value.trim();
          const c = t === '' ? null : readDollars(t);
          const problem =
            t !== '' && c === null ? `${label}: enter dollars, like 4250 or 4,250.50.` : c !== null && c > MONTHLY_MAX_CENTS ? `${label} must be ${money(MONTHLY_MAX_CENTS)} or less.` : null;
          onError(name, problem);
          if (!problem) onChange(c);
        }}
      />
      {error ? (
        <span id={captionId} className="mt-0.5 block text-[11px] font-medium text-neg">{error}</span>
      ) : (
        <span id={captionId} className="mt-0.5 block text-[11px] text-muted">{monthlyAverageCaption(averaged, average, cents === null)}</span>
      )}
    </label>
  );
}

/** One summary tile. Words wrap rather than end in "…" on a phone (QA: "Through pl…"). */
function Stat({ label, value, note, tint }: { label: string; value: ReactNode; note?: ReactNode; tint: string }) {
  return (
    <div className={`min-w-0 rounded-2xl bg-gradient-to-br p-3 sm:p-4 ${tint}`}>
      <p className="text-[11px] font-semibold leading-snug opacity-80 sm:text-xs">{label}</p>
      <p className="num mt-0.5 text-lg font-bold leading-tight text-ink [overflow-wrap:anywhere] sm:mt-1 sm:text-2xl">{value}</p>
      {note && <p className="mt-0.5 text-[11px] leading-snug text-muted">{note}</p>}
    </div>
  );
}

export function Forecast({ start, saved, averagedMonths, averaged, basis }: { start: ForecastStart; saved: ForecastPlan; averagedMonths: number; averaged: AveragedMonths; basis?: string }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [plan, setPlan] = useState<ForecastPlan>(saved);
  const [pending, startSave] = useTransition();
  // Field problems by name; Save waits until there are none.
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Changing it re-creates the fields, so they show the plan again after Undo changes / Start over.
  const [formKey, setFormKey] = useState(0);
  // Set by "Start over": saving then asks first, listing what would change.
  const [startedOver, setStartedOver] = useState(false);
  const startYear = Number(start.month.slice(0, 4));
  const [eventError, setEventError] = useState<string | null>(null);
  const [draft, setDraft] = useState<EventDraft>({ label: '', year: String(startYear + 1), kind: 'once', direction: 'out', amount: '', endYear: '' });
  const set = <K extends keyof ForecastPlan>(k: K, v: ForecastPlan[K]) => setPlan((p) => ({ ...p, [k]: v }));
  const onError = (name: string, error: string | null) =>
    setErrors((e) => {
      if ((e[name] ?? null) === error) return e;
      const next = { ...e };
      if (error) next[name] = error;
      else delete next[name];
      return next;
    });
  const show = (next: ForecastPlan) => {
    setPlan(next);
    setErrors({});
    setFormKey((k) => k + 1);
  };

  // When the saved plan changes underneath (after Save, or Undo of a save), follow it unless there are edits.
  const [base, setBase] = useState(saved);
  if (base !== saved) {
    setBase(saved);
    if (planChanges(base, saved).length > 0 && planChanges(base, plan).length === 0) show(saved);
  }

  const changes = useMemo(() => planChanges(saved, plan), [saved, plan]);
  const dirty = changes.length > 0;
  const invalid = Object.values(errors);
  const warnings = useMemo(() => planWarnings(plan), [plan]);

  // The save bar sits in the page's flow, under the Assumptions card (QA 2026-12-18: as a bar stuck to
  // the bottom of the screen it covered the fields under the one being edited). The cards' headers say
  // when there are unsaved changes, and their "Save" saves (QA 2026-12-18 F1: it only scrolled to the
  // bar, which is often off screen). A field in red can't be saved: then it goes to the bar, which says so.
  const saveRef = useRef<HTMLButtonElement>(null);
  const toBar = () => {
    saveRef.current?.scrollIntoView({ block: 'center', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    saveRef.current?.focus({ preventScroll: true });
  };
  const unsavedNote = dirty && (
    <button
      type="button"
      data-testid="forecast-header-save"
      disabled={pending}
      onClick={() => (invalid.length > 0 ? toBar() : void save())}
      className="-my-2 -mr-2 inline-flex min-h-11 items-center gap-1.5 px-2 text-xs font-medium text-accent disabled:opacity-60"
    >
      <span className="size-2 rounded-full bg-amber-500" aria-hidden />
      {pending ? 'Saving…' : `${changes.length} unsaved · Save`}
    </button>
  );

  const milestonesRef = useRef<HTMLElement>(null);
  const [moreColumns, setMoreColumns] = useState(false);
  // Empty space after the last column on a phone, so the scroll's far end is a column edge (QA F3).
  const [tail, setTail] = useState<number | null>(null);
  useEffect(() => {
    const row = milestonesRef.current?.querySelector<HTMLElement>('.scroll-fade');
    const cols = row?.querySelectorAll<HTMLElement>('thead th');
    if (!row || !cols || cols.length < 2) return;
    const measure = () => {
      const year = cols[0]!.getBoundingClientRect().width;
      const column = cols[1]!.getBoundingClientRect().width;
      setTail(snapTail(row.clientWidth, year, column, MONEY_COLS));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  const result = useMemo(() => runForecast(start, plan), [start, plan]);
  const nowNet = start.cashCents + start.investCents + start.realEstateCents - start.otherDebtCents - start.mortgages.reduce((s, m) => s + m.balanceCents, 0);
  const last = result.years.at(-1)!;
  const atRetire = result.retireYear === null ? null : result.years.find((y) => y.year === result.retireYear);
  const chart = [
    { year: startYear - 1, invest: start.investCents, cash: Math.max(0, start.cashCents), home: start.realEstateCents, debt: -(start.otherDebtCents + start.mortgages.reduce((s, m) => s + m.balanceCents, 0)), net: nowNet },
    ...result.years.map((y) => ({ year: y.year, invest: y.investCents, cash: Math.max(0, y.cashCents), home: y.realEstateCents, debt: -y.debtCents, net: y.netWorthCents })),
  ];
  const names: Record<string, string> = { invest: 'Investments', cash: 'Cash', home: 'Real estate', debt: 'Debt', net: 'Net worth' };

  const addEvent = (e: Omit<ForecastEvent, 'id'>) => set('events', [...plan.events, { ...e, id: Math.random().toString(36).slice(2, 10) }].sort((a, b) => a.year - b.year));

  const changeList = (list: string[]) => (
    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm">
      {list.slice(0, 12).map((c) => (
        <li key={c}>{c}</li>
      ))}
      {list.length > 12 && <li>and {list.length - 12} more</li>}
    </ul>
  );

  const undoSave = async (version: number) => {
    try {
      const r = await undoForecastSave(version).catch(offline);
      if (!r.ok) return toast.error(r.error);
      toast.info('The plan is back to how it was before you saved.');
      router.refresh();
    } catch {
      toast.error('That didn’t work: Tally couldn’t reach the server. Check your connection and try again.');
    }
  };

  const save = async () => {
    if (startedOver) {
      const ok = await confirm({
        title: 'Save the starting assumptions?',
        body: <div>This replaces your saved plan:{changeList(changes)}</div>,
        confirmLabel: 'Save plan',
        danger: true,
      });
      if (!ok) return;
    }
    startSave(async () => {
      try {
        const r = await saveForecast(plan).catch(offline);
        if (!r.ok) return toast.error(r.error);
        setStartedOver(false);
        toast.success('Plan saved', { label: 'Undo', run: () => void undoSave(r.data.version) });
        router.refresh();
      } catch {
        toast.error('That didn’t work: Tally couldn’t reach the server. Check your connection and try again.');
      }
    });
  };

  /** Back to the saved plan: drops edits that weren't saved. */
  const undoChanges = () => {
    show(saved);
    setStartedOver(false);
  };

  /** The starting assumptions, after asking; nothing is saved until Save plan, and Undo brings the plan back. */
  const startOver = async () => {
    const lost = planChanges(plan, DEFAULT_PLAN);
    if (!lost.length) return toast.info('The plan already uses the starting assumptions.');
    const ok = await confirm({
      title: 'Start over with the starting assumptions?',
      body: <div>These would change. Nothing is saved until you tap Save plan.{changeList(lost)}</div>,
      confirmLabel: 'Start over',
      danger: true,
    });
    if (!ok) return;
    const before = plan;
    const wasStartedOver = startedOver;
    show(DEFAULT_PLAN);
    setStartedOver(true);
    toast.info('Starting assumptions filled in. Not saved yet.', {
      label: 'Undo',
      run: () => {
        show(before);
        setStartedOver(wasStartedOver);
      },
    });
  };

  return (
    <div className="space-y-4">
      {/* Two small tiles a row on phones, so the chart isn't pushed off the first screen. */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Stat label="Net worth today" value={moneyCompact(nowNet)} note={money(nowNet)} tint="from-slate-500/10 to-transparent text-slate-600 dark:text-slate-300" />
        <Stat
          label={atRetire ? `At retirement (${atRetire.year})` : 'Retirement'}
          value={atRetire ? moneyCompact(atRetire.netWorthCents) : '—'}
          note={atRetire ? `Age ${plan.retireAge}` : 'Enter your age below'}
          tint="from-violet-500/15 to-transparent text-violet-600 dark:text-violet-300"
        />
        <Stat label={`In ${plan.years} years (${last.year})`} value={moneyCompact(last.netWorthCents)} note={last.age !== null ? `Age ${last.age}` : undefined} tint="from-indigo-500/15 to-transparent text-indigo-600 dark:text-indigo-300" />
        <Stat
          label="Savings last"
          value={savingsLastLabel(result.runsOutYear, last.year)}
          note={result.runsOutYear ? 'Spending more than comes in' : `${moneyCompact(last.investCents)} invested in ${last.year}`}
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

      {/* minmax(0, 1fr) columns: the life-event chips row scrolls instead of widening the card. */}
      {/* Phones: Assumptions, the save bar, then Life events. From lg: the two cards side by side, the
          bar under both. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="card order-1 p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-semibold">Assumptions</h2>
            {unsavedNote}
          </div>
          <div key={formKey}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Num name="currentAge" label="Your age" value={plan.currentAge} onChange={(v) => set('currentAge', v)} onError={onError} error={errors.currentAge} />
              <Num name="retireAge" label="Retire at age" value={plan.retireAge} onChange={(v) => set('retireAge', v ?? DEFAULT_PLAN.retireAge)} onError={onError} error={errors.retireAge} />
              <Num name="years" label="Years to show" value={plan.years} onChange={(v) => set('years', v ?? DEFAULT_PLAN.years)} onError={onError} error={errors.years} />
              <Num name="investReturnPct" label="Investment return" suffix="%" value={plan.investReturnPct} onChange={(v) => set('investReturnPct', v ?? 0)} onError={onError} error={errors.investReturnPct} hint="Per year, before inflation" />
              <Num name="homeGrowthPct" label="Home values grow" suffix="%" value={plan.homeGrowthPct} onChange={(v) => set('homeGrowthPct', v ?? 0)} onError={onError} error={errors.homeGrowthPct} />
              <Num name="raisePct" label="Yearly raise" suffix="%" value={plan.raisePct} onChange={(v) => set('raisePct', v ?? 0)} onError={onError} error={errors.raisePct} />
              <Num name="inflationPct" label="Spending rises" suffix="%" value={plan.inflationPct} onChange={(v) => set('inflationPct', v ?? 0)} onError={onError} error={errors.inflationPct} />
              <Num name="retireSpendingPct" label="Retirement spending" suffix="%" value={plan.retireSpendingPct} onChange={(v) => set('retireSpendingPct', v ?? 100)} onError={onError} error={errors.retireSpendingPct} hint="Of what you spend now" />
            </div>
            {warnings.length > 0 && (
              <ul role="status" className="mt-3 space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                {warnings.map((w) => (
                  <li key={w} className="flex items-start gap-1.5">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {w}
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mb-2 mt-4 text-sm font-semibold">Each month</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <MoneyInput name="jobIncomeCents" label="Job income" cents={plan.jobIncomeCents} average={start.jobIncomeCents} averaged={averaged} onChange={(c) => set('jobIncomeCents', c)} onError={onError} error={errors.jobIncomeCents} />
              <MoneyInput name="otherIncomeCents" label="Other income" cents={plan.otherIncomeCents} average={start.otherIncomeCents} averaged={averaged} onChange={(c) => set('otherIncomeCents', c)} onError={onError} error={errors.otherIncomeCents} />
              <MoneyInput name="spendingCents" label="Spending" cents={plan.spendingCents} average={start.spendingCents} averaged={averaged} onChange={(c) => set('spendingCents', c)} onError={onError} error={errors.spendingCents} />
            </div>
          </div>
          <p className="mt-2 text-[11px] text-muted">
            {basis ?? `Averages are from your last ${averagedMonths} month${averagedMonths === 1 ? '' : 's'}.`} Other income (rent, card benefits)
            continues in retirement; job income stops. What's left over each month is invested.
          </p>
        </section>

        <section className="card order-3 p-4 sm:p-5 lg:order-2">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-semibold">Life events</h2>
            {/* From lg the Assumptions card beside it already says so. */}
            <span className="lg:hidden">{unsavedNote}</span>
          </div>
          {/* One sideways row on a phone (faded while there's more), wrapped from sm up. */}
          <ScrollRow label="Common life events" className="-mx-4 mb-3 flex gap-1.5 px-4 sm:mx-0 sm:flex-wrap sm:px-0">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="min-h-9 shrink-0 whitespace-nowrap rounded-full border border-line bg-surface-2 px-2.5 py-1 text-xs font-medium hover:border-accent"
                onClick={() => {
                  setEventError(null);
                  setDraft((d) => ({ ...d, label: `${p.emoji} ${p.label}`, kind: p.kind, direction: p.amount < 0 ? 'out' : 'in', amount: String(Math.abs(p.amount)) }));
                }}
              >
                {p.emoji} {p.label}
              </button>
            ))}
          </ScrollRow>
          <form
            className="grid grid-cols-2 gap-2 sm:grid-cols-6"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              // Same checks as the server: a year in the forecast, an amount above zero (in or out is the menu).
              const read = readEventDraft(draft, startYear);
              if ('error' in read) return setEventError(read.error);
              addEvent(read.event);
              setEventError(null);
              setDraft((d) => ({ ...d, label: '', amount: '', endYear: '' }));
            }}
          >
            <input className={`${field} col-span-2 sm:col-span-6`} placeholder="What happens" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            <select className={`${field} sm:col-span-2`} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as ForecastEvent['kind'] })}>
              <option value="once">One time</option>
              <option value="monthly">Every month</option>
            </select>
            <select className={`${field} sm:col-span-2`} value={draft.direction} onChange={(e) => setDraft({ ...draft, direction: e.target.value as EventDraft['direction'] })}>
              <option value="out">Money out</option>
              <option value="in">Money in</option>
            </select>
            <input className={`${field} sm:col-span-2`} inputMode="decimal" placeholder="Amount" aria-label="Amount" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
            <input className={`${field} sm:col-span-2`} inputMode="numeric" placeholder={`Year (${startYear} or later)`} aria-label="Year" value={draft.year} onChange={(e) => setDraft({ ...draft, year: e.target.value })} />
            {draft.kind === 'monthly' && (
              <input className={`${field} sm:col-span-2`} inputMode="numeric" placeholder="Until year (optional)" aria-label="Until year" value={draft.endYear} onChange={(e) => setDraft({ ...draft, endYear: e.target.value })} />
            )}
            <button className={`${buttonClass.secondary} col-span-2 sm:col-span-2`}>
              <Plus className="size-4" aria-hidden /> Add
            </button>
          </form>
          {eventError && (
            <p role="alert" className="mt-2 text-sm font-medium text-neg">
              {eventError}
            </p>
          )}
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
        {/* The save bar, in the page's flow so it never covers a field; always there (Saved when
            nothing changed), so it appearing doesn't move the page. */}
        <div className="order-2 lg:order-3 lg:col-span-2">
          <div
            className={`flex flex-wrap items-center justify-end gap-x-2 gap-y-1 rounded-2xl border p-1.5 ${
              dirty ? 'border-amber-500/40 bg-amber-500/10' : 'border-transparent'
            }`}
          >
            {dirty && (
              <details className="mr-auto min-w-0 text-sm">
                <summary className="flex min-h-11 cursor-pointer items-center px-2 font-medium">
                  {changes.length} unsaved change{changes.length === 1 ? '' : 's'}
                </summary>
                <div className="max-h-48 overflow-y-auto px-2 pb-1 text-muted">{changeList(changes)}</div>
              </details>
            )}
            {invalid.length > 0 && (
              <span className="order-last w-full px-2 pb-1 text-right text-xs font-medium text-neg">
                Fix the {invalid.length === 1 ? 'field' : `${invalid.length} fields`} in red to save
              </span>
            )}
            <button
              type="button"
              className={`${buttonClass.ghost} min-h-11 min-w-11`}
              onClick={undoChanges}
              disabled={!dirty && invalid.length === 0}
              title="Go back to your saved plan"
              aria-label="Undo changes"
            >
              <RotateCcw className="size-4" aria-hidden /> <span className={dirty ? 'hidden sm:inline' : ''}>Undo changes</span>
            </button>
            <button ref={saveRef} type="button" className={`${buttonClass.primary} min-h-11`} disabled={!dirty || pending || invalid.length > 0} onClick={() => void save()}>
              <Save className="size-4" aria-hidden /> {pending ? 'Saving…' : dirty ? 'Save plan' : 'Saved'}
            </button>
          </div>
          <div className="flex justify-end">
            <button type="button" className="min-h-11 px-2 text-xs font-medium text-muted underline-offset-2 hover:text-neg hover:underline" onClick={() => void startOver()}>
              Start over with the starting assumptions…
            </button>
          </div>
        </div>
      </div>

      <section ref={milestonesRef} className="card p-4 sm:p-5">
        <div className="mb-1 flex min-h-11 items-center justify-between gap-2">
          <h2 className="font-semibold">Milestones</h2>
          {/* Phones: says there are more columns to the right, and goes there; gone at the end. */}
          {moreColumns && (
            <button
              type="button"
              className="-mr-2 inline-flex min-h-11 items-center gap-0.5 px-2 text-xs font-medium text-accent"
              onClick={() => {
                const row = milestonesRef.current?.querySelector<HTMLElement>('.scroll-fade');
                if (row) scrollRowRight(row);
              }}
            >
              More columns <ChevronRight className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
        {/* Scrolls sideways on phones: the Year column stays put (a set width, opaque, above the others,
            with an edge line once they slide under it) and the right edge fades while there's more to
            the right (gone at the end). No side padding on the scroller: the sticky Year cells carry
            it, so nothing shows to their left. Every column after Year has the same set width, and a
            swipe comes to rest at a column's edge just right of the Year column (snap, `scroll-pl` =
            its width); the space after the last column (`tail`) makes the far end such an edge too, so
            no figure or heading ever stops half under the Year column (QA 2026-12-18 F3). */}
        <ScrollRow fade="end" label="Milestones by year" className="-mx-4 snap-x snap-mandatory scroll-pl-[7rem] sm:mx-0" onEdges={(e) => setMoreColumns(!e.end)}>
            <table
              className={`table-fixed text-sm ${tail === null ? 'w-full min-w-[34.5rem]' : ''}`}
              style={tail === null ? undefined : { width: `calc(${YEAR_COL} + ${MONEY_COLS} * ${MONEY_COL} + ${tail}px)` }}
            >
              <colgroup>
                <col style={{ width: YEAR_COL }} />
                {Array.from({ length: MONEY_COLS }, (_, i) => (
                  <col key={i} style={{ width: i === MONEY_COLS - 1 && tail ? `calc(${MONEY_COL} + ${tail}px)` : MONEY_COL }} />
                ))}
              </colgroup>
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className={`${yearCol} bg-surface py-1 font-medium`}>Year</th>
                  <th className="snap-start py-1 pl-3 text-right font-medium">Income</th>
                  <th className="snap-start py-1 pl-3 text-right font-medium">Spending</th>
                  <th className="snap-start py-1 pl-3 text-right font-medium">Investments</th>
                  <th className="snap-start py-1 pl-3 text-right font-medium">Debt</th>
                  <th className="snap-start py-1 pl-3 text-right font-medium">
                    {/* The space after it (`tail`) stays empty: the figures line up under the heading. */}
                    <span className="inline-block pr-4 sm:pr-0" style={tail ? { marginRight: tail } : undefined}>
                      Net worth
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="num divide-y divide-line">
                {result.years
                  .filter((y, i) => i === 0 || (y.year - startYear) % 5 === 4 || y.year === result.retireYear || i === result.years.length - 1)
                  .map((y) => {
                    const retire = y.year === result.retireYear;
                    return (
                      <tr key={y.year} className={retire ? 'bg-violet-500/10' : ''}>
                        <td
                          className={`${yearCol} py-1.5 ${
                            retire ? '[background:linear-gradient(rgb(139_92_246/0.1),rgb(139_92_246/0.1)),var(--surface)]' : 'bg-surface'
                          }`}
                        >
                          {y.year}
                          {y.age !== null && <span className="text-muted"> · {y.age}</span>}
                          {retire && <span className="block text-[11px] leading-tight text-violet-600 dark:text-violet-300">retire</span>}
                        </td>
                        <td className="py-1.5 pl-3 text-right text-pos">{moneyCompact(y.incomeCents)}</td>
                        <td className="py-1.5 pl-3 text-right">{moneyCompact(y.spendingCents)}</td>
                        <td className="py-1.5 pl-3 text-right">{moneyCompact(y.investCents)}</td>
                        <td className="py-1.5 pl-3 text-right">{moneyCompact(y.debtCents)}</td>
                        <td className="py-1.5 pl-3 text-right font-semibold">
                          <span className="inline-block pr-4 sm:pr-0" style={tail ? { marginRight: tail } : undefined}>
                            {moneyCompact(y.netWorthCents)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
        </ScrollRow>
        <p className="mt-2 text-[11px] text-muted">A simple projection from your own assumptions, not financial advice. Amounts are in future dollars; taxes aren't modeled.</p>
      </section>

    </div>
  );
}
