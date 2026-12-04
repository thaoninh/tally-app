'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveColorTheme } from '@/app/actions';
import { THEMES, type ThemeKey } from '@/lib/themes';

/**
 * Pick Tally's color theme. The choice shows right away (the wrapper's data-theme is switched in the
 * page) and is saved for this person on all their devices.
 */
export function ThemeSettings({ theme }: { theme: ThemeKey }) {
  const router = useRouter();
  const [current, setCurrent] = useState<ThemeKey>(theme);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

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

  return (
    <fieldset>
      <legend className="text-sm font-medium">Color theme</legend>
      <p className="mb-2 text-xs text-muted">Changes the colors of buttons, links and the Home card. Teal is the original.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {THEMES.map((t) => {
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
                onChange={() => choose(t.key)}
                className="sr-only"
              />
              <span
                aria-hidden
                className="size-6 shrink-0 rounded-full ring-1 ring-black/10"
                style={{ background: `linear-gradient(135deg, ${t.swatch[0]}, ${t.swatch[1]})` }}
              />
              <span className="min-w-0 flex-1">{t.label}</span>
              {checked && <span className="text-xs text-muted">On</span>}
            </label>
          );
        })}
      </div>
      {error && <p className="mt-2 text-sm text-neg" role="status">{error}</p>}
    </fieldset>
  );
}
