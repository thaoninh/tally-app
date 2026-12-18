import type { ReactNode } from 'react';
import { amountTone, heroMoney, money } from '@/lib/format';

export { ScrollRow } from './ScrollRow';

/**
 * An amount, in the app's one color convention (`amountTone` in src/lib/format.ts): with `colored`,
 * money in is green and money out stays the normal text color with its minus sign; red is only for a
 * warning (`warn`: overspent, over budget). `hero` is for a page's big summary numbers: whole dollars
 * from $10,000 up (`heroMoney`). Lists keep cents.
 */
export function Money({
  cents,
  className = '',
  signed = false,
  colored = false,
  warn = false,
  hero = false,
}: {
  cents: number;
  className?: string;
  /** Show + for money in. */
  signed?: boolean;
  /** Green for money in. */
  colored?: boolean;
  /** Red when negative: the number is a warning (left over below zero, over budget). */
  warn?: boolean;
  /** A big summary number: no cents from $10,000 up. */
  hero?: boolean;
}) {
  const base = hero ? heroMoney(cents) : money(cents);
  const text = signed && cents > 0 ? `+${base}` : base;
  const color = colored ? amountTone(cents, { warn }) : warn && cents < 0 ? 'text-neg' : '';
  return <span className={`num ${color} ${className}`}>{text}</span>;
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({
  title,
  action,
  children,
  className = '',
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card p-4 sm:p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * Nothing to show yet. Say why and what to do next: `title` for a short heading, `children` for the
 * guidance, `action` for a button or link that fixes it.
 */
export function Empty({ children, title, action }: { children: ReactNode; title?: ReactNode; action?: ReactNode }) {
  if (!title && !action) return <p className="py-6 text-center text-sm text-muted">{children}</p>;
  return (
    <div className="flex flex-col items-center gap-1 py-6 text-center">
      {title && <p className="text-sm font-semibold">{title}</p>}
      <p className="max-w-sm text-sm text-muted">{children}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** A grey placeholder block shown while something loads (pulses, still under reduced motion). */
export function Skeleton({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`block animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none ${className}`} />;
}

export const buttonClass = {
  primary:
    'inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink shadow-sm transition hover:opacity-90 disabled:opacity-50',
  secondary:
    'inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-medium transition hover:bg-surface-2 disabled:opacity-50',
  ghost:
    'inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink disabled:opacity-50',
  danger:
    'inline-flex items-center justify-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium text-neg transition hover:bg-surface-2 disabled:opacity-50',
  /** A filled, red-tinted delete button that stands out next to a primary one. */
  dangerFilled:
    'inline-flex items-center justify-center gap-2 rounded-xl bg-neg/10 px-4 py-2.5 text-sm font-semibold text-neg transition hover:bg-neg/20 disabled:opacity-50',
};

/**
 * Buttons that are just an icon on phones (44×44 tap target) and icon + label from `sm` up.
 * Give them an aria-label and title, since the label is hidden on phones.
 */
export const iconButtonClass = {
  primary:
    'inline-flex size-11 items-center justify-center gap-2 rounded-xl bg-accent text-sm font-semibold text-accent-ink shadow-sm transition hover:opacity-90 disabled:opacity-50 sm:size-auto sm:px-4 sm:py-2.5',
  secondary:
    'inline-flex size-11 items-center justify-center gap-2 rounded-xl border border-line bg-surface text-sm font-medium transition hover:bg-surface-2 disabled:opacity-50 sm:size-auto sm:px-4 sm:py-2.5',
  danger:
    'inline-flex size-11 items-center justify-center gap-2 rounded-xl border border-line text-sm font-medium text-neg transition hover:bg-surface-2 disabled:opacity-50 sm:size-auto sm:px-4 sm:py-2.5',
};

export function Pill({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' | 'accent' }) {
  const tones = {
    muted: 'bg-surface-2 text-muted',
    warn: 'bg-warn-soft text-warn',
    accent: 'bg-accent-soft text-accent',
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}

/**
 * A collapsible section with its own tint, so a long page (Settings) is easy to scan: closed by
 * default, and each one's color shows where a new section starts while scrolling.
 */
export function Section({
  title,
  hint,
  color,
  action,
  defaultOpen = false,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  color: string;
  action?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      open={defaultOpen}
      className="group card overflow-hidden border-l-4"
      style={{ borderLeftColor: color, background: `color-mix(in srgb, ${color} 9%, var(--surface))` }}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold">{title}</span>
          {hint && <span className="block truncate text-xs text-muted">{hint}</span>}
        </span>
        {action}
        <svg viewBox="0 0 20 20" className="size-5 shrink-0 text-muted transition group-open:rotate-180" aria-hidden>
          <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      <div className="border-t px-4 pb-4 pt-3 sm:px-5 sm:pb-5" style={{ borderTopColor: `color-mix(in srgb, ${color} 25%, var(--line))` }}>
        {children}
      </div>
    </details>
  );
}
