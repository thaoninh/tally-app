'use client';

import { offline } from '@/lib/friendly-error';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveFeatures } from '@/app/actions';
import { NEEDS_GEMINI, type FeatureKey } from '@/lib/features';
import { useToast } from './Feedback';

export type FeatureChoice = { key: FeatureKey; label: string; hint: string; needsGemini: boolean };

/**
 * One switch per feature this Tally offers; each change is saved right away and says "Saved". A feature that needs a
 * Gemini key nobody has set up is greyed out and can't be turned on.
 */
export function FeatureSettings({
  enabled,
  features,
  geminiHelp,
}: {
  enabled: FeatureKey[];
  features: FeatureChoice[];
  /** Where to add the Gemini key, when this Tally has a page for it. */
  geminiHelp: { href: string; label: string } | null;
}) {
  const router = useRouter();
  const [on, setOn] = useState(() => new Set(enabled));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();

  const toggle = (key: FeatureKey, value: boolean) => {
    const next = new Set(on);
    if (value) next.add(key);
    else next.delete(key);
    const before = on;
    setOn(next);
    setError(null);
    start(async () => {
      const result = await saveFeatures([...next]).catch(offline);
      if (!result.ok) {
        setOn(before);
        setError(result.error);
        toast.error(result.error);
        return;
      }
      const label = features.find((f) => f.key === key)?.label ?? 'Feature';
      toast.success(`Saved: ${label} ${value ? 'on' : 'off'}`);
      // Turning the Tally agent on opens a new chat with it (bug #33).
      if (key === 'agent' && value) router.push('/?chat=new');
      else router.refresh();
    });
  };

  return (
    <>
      <ul className="divide-y divide-line">
        {features.map((f) => {
          const locked = f.needsGemini;
          const checked = !locked && on.has(f.key);
          return (
            <li key={f.key}>
              <label className={`flex min-h-11 items-center gap-3 py-2 ${locked ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                <span className={`min-w-0 flex-1 ${locked ? 'opacity-60' : ''}`}>
                  <span className="block text-sm font-medium">{f.label}</span>
                  <span className="block text-xs text-muted">{f.hint}</span>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={checked}
                  disabled={pending || locked}
                  onChange={(e) => toggle(f.key, e.target.checked)}
                  aria-label={f.label}
                  aria-describedby={locked ? `needs-gemini-${f.key}` : undefined}
                  className="peer sr-only"
                />
                <span
                  aria-hidden
                  className="relative h-6 w-11 shrink-0 rounded-full bg-line transition peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-disabled:opacity-60 after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-5"
                />
              </label>
              {locked && (
                <p id={`needs-gemini-${f.key}`} className="mb-2 rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
                  🔒 {NEEDS_GEMINI}
                  {geminiHelp && (
                    <>
                      {' '}
                      <Link href={geminiHelp.href} className="font-medium text-accent">
                        {geminiHelp.label}
                      </Link>
                    </>
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="mt-2 text-sm text-neg" role="status">{error}</p>}
    </>
  );
}
