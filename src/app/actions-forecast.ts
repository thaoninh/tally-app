'use server';

import { z } from 'zod';
import { getDb } from '@/db';
import { run } from '@/server/action-runner';
import { forecastPlanSchema, savePlan, undoPlanSave } from '@/server/forecast';

/** Saves the Forecast plan; the version it returns lets the page offer Undo. */
export async function saveForecast(plan: z.infer<typeof forecastPlanSchema>) {
  return run(async () => savePlan(await getDb(), forecastPlanSchema.parse(plan)));
}

/** Puts back the plan from before that save. */
export async function undoForecastSave(version: number) {
  return run(async () => undoPlanSave(await getDb(), z.number().int().positive().parse(version)));
}
