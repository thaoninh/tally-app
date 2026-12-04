import { cache } from 'react';
import { getDb } from '@/db';
import type { FeatureKey } from '@/lib/features';
import { requireUser } from './auth';
import { getFeatures } from './mutations';

/** The signed-in person's features, read once per request. */
export const myFeatures = cache(async (): Promise<Set<FeatureKey>> => {
  const user = await requireUser();
  return getFeatures(await getDb(), user.id);
});
