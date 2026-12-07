import type { FeatureSetup } from '@/lib/features';
import { geminiConfigured } from './ai';
import { isSelfHosted } from './setup-key';

/** What this Tally has, for deciding which features can be on (`featureBlock`). Read fresh each time: a Gemini key can be added in Getting started. */
export const featureSetup = (): FeatureSetup => ({ gemini: geminiConfigured(), selfHosted: isSelfHosted() });
