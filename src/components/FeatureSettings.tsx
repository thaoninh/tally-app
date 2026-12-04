'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveFeatures } from '@/app/actions';
import { FEATURES, type FeatureKey } from '@/lib/features';

/** One switch per feature; each change is saved right away. */
export function FeatureSettings({ enabled }: { enabled: FeatureKey[] }) {
  const router = useRouter();
  const [on, setOn] = useState(() => new Set(enabled));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggle = (key: FeatureKey, value: boolean) => {
    const next = new Set(on);
    if (value) next.add(key);
    else next.delete(key);
    const before = on;
    setOn(next);
    setError(null);
    start(async () => {
      const result = await saveFeatures([...next]);
      if (!result.ok) {
        setOn(before);
        setError(result.error);
        return;
      }
      // Turning the Tally agent on opens a new chat with it (bug #33).
      if (key === 'agent' && value) router.push('/?chat=new');
      else router.refresh();
    });
  };

  return (
    <>
      <ul className="divide-y divide-line">
        {FEATURES.map((f) => {
          const checked = on.has(f.key);
          return (
            <li key={f.key}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{f.label}</span>
                  <span className="block text-xs text-muted">{f.hint}</span>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={checked}
                  disabled={pending}
                  onChange={(e) => toggle(f.key, e.target.checked)}
                  aria-label={f.label}
                  className="peer sr-only"
                />
                <span
                  aria-hidden
                  className="relative h-6 w-11 shrink-0 rounded-full bg-line transition peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-disabled:opacity-60 after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-5"
                />
              </label>
            </li>
          );
        })}
      </ul>
      {error && <p className="mt-2 text-sm text-neg" role="status">{error}</p>}
    </>
  );
}
