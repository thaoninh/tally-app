'use client';

import Link from 'next/link';
import { createContext, useContext, type ReactNode } from 'react';
import { FEATURES, type FeatureKey } from '@/lib/features';
import { PageHeader } from './ui';

const FeaturesContext = createContext<ReadonlySet<FeatureKey> | null>(null);

export function FeaturesProvider({ enabled, children }: { enabled: readonly FeatureKey[]; children: ReactNode }) {
  return <FeaturesContext.Provider value={new Set(enabled)}>{children}</FeaturesContext.Provider>;
}

/** Whether the signed-in person has this feature on. Outside the app shell everything counts as on. */
export function useFeature(key: FeatureKey): boolean {
  const enabled = useContext(FeaturesContext);
  return enabled === null || enabled.has(key);
}

/** Shown instead of a page whose feature is turned off. */
export function FeatureOff({ feature }: { feature: FeatureKey }) {
  const label = FEATURES.find((f) => f.key === feature)?.label ?? 'This feature';
  return (
    <>
      <PageHeader title={label} />
      <div className="rounded-2xl border border-line bg-surface p-6 text-center text-sm">
        <p className="mb-3 text-muted">{label} is turned off for you.</p>
        <Link href="/settings#features" className="font-medium text-accent">
          Turn it on in Settings → Features
        </Link>
      </div>
    </>
  );
}
