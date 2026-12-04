'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { saveColorTheme } from '@/app/actions';
import { swatchBackground, THEMES, type Theme, type ThemeKey } from '@/lib/themes';

const MAIN = THEMES.filter((t) => !t.fun);
const FUN = THEMES.filter((t) => t.fun);

/**
 * Pick Tally's color theme. The choice shows right away (the wrapper's data-theme is switched in the
 * page) and is saved for this person on all their devices.
 */
export function ThemeSettings({ theme }: { theme: ThemeKey }) {
  const router = useRouter();
  const [current, setCurrent] = useState<ThemeKey>(theme);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);

  // Close the "More fun themes" dropdown on a click outside it or on Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!detailsRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const apply = (key: ThemeKey) => {
    document.querySelector('[data-theme]')?.setAttribute('data-theme', key);
  };

  const choose = (key: ThemeKey) => {
    if (key === current) return;
    const before = current;
    setCurrent(key);
    setError(null);
    apply(key);
    start(async () => {
      const result = await saveColorTheme(key);
      if (!result.ok) {
        setCurrent(before);
        apply(before);
        setError(result.error);
        return;
      }
      router.refresh();
    });
  };

  const option = (t: Theme) => {
    const checked = current === t.key;
    return (
      <label
        key={t.key}
        className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium transition hover:bg-surface-2 has-[:checked]:border-ink has-[:checked]:ring-1 has-[:checked]:ring-ink has-[:focus-visible]:ring-2"
      >
        <input
          type="radio"
          name="color-theme"
          value={t.key}
          checked={checked}
          disabled={pending}
          onChange={() => {
            choose(t.key);
            if (t.fun) setOpen(false);
          }}
          className="sr-only"
        />
        <span aria-hidden className="size-6 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: swatchBackground(t) }} />
        <span className="min-w-0 flex-1">{t.label}</span>
        {checked && <span className="text-xs text-muted">On</span>}
        {t.icon && <span aria-hidden className="text-lg leading-none">{t.icon}</span>}
      </label>
    );
  };

  const funPick = FUN.find((t) => t.key === current);

  return (
    <fieldset>
      <legend className="text-sm font-medium">Color theme</legend>
      <p className="mb-2 text-xs text-muted">Changes the colors of buttons, links and the Home card. Teal is the original.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{MAIN.map(option)}</div>
      <details
        ref={detailsRef}
        open={open}
        onToggle={(e) => setOpen(e.currentTarget.open)}
        className="group/fun relative mt-2"
      >
        <summary
          className={`flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition hover:bg-surface-2 [&::-webkit-details-marker]:hidden ${
            funPick ? 'border-ink bg-surface ring-1 ring-ink' : 'border-dashed border-line bg-surface'
          }`}
        >
          {funPick ? (
            <>
              <span aria-hidden className="size-6 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: swatchBackground(funPick) }} />
              <span className="min-w-0 flex-1">{funPick.label}</span>
              <span className="text-xs text-muted">On</span>
              <span aria-hidden className="text-lg leading-none">{funPick.icon}</span>
            </>
          ) : (
            <>
              <span aria-hidden className="text-lg leading-none">🎉</span>
              <span className="min-w-0 flex-1">
                More fun themes <span aria-hidden>{FUN.map((t) => t.icon).join('')}</span>
              </span>
            </>
          )}
          <svg aria-hidden viewBox="0 0 20 20" className="size-4 shrink-0 text-muted transition group-open/fun:rotate-180">
            <path d="M5 7.5 10 12.5 15 7.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="absolute inset-x-0 top-full z-20 mt-1 grid gap-1.5 rounded-xl border border-line bg-surface p-1.5 shadow-lg sm:grid-cols-2">
          {FUN.map(option)}
        </div>
      </details>
      {error && <p className="mt-2 text-sm text-neg" role="status">{error}</p>}
    </fieldset>
  );
}
