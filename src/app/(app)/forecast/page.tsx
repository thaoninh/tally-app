import { Forecast } from '@/components/Forecast';
import { PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { todayIso } from '@/lib/format';
import { requireUser } from '@/server/auth';
import { myFeatures } from '@/server/features';
import { FeatureOff } from '@/components/Features';
import { forecastStart, getPlan } from '@/server/forecast';

export const metadata = { title: 'Forecast' };

export default async function ForecastPage() {
  await requireUser();
  if (!(await myFeatures()).has('forecast')) return <FeatureOff feature="forecast" />;
  const db = await getDb();
  const [{ averagedMonths, averaged, basis, ...start }, plan] = await Promise.all([forecastStart(db, todayIso()), getPlan(db)]);
  return (
    <>
      <PageHeader title="Forecast" subtitle="Where your net worth is heading, and what life events would change" />
      <Forecast start={start} saved={plan} averagedMonths={averagedMonths} averaged={averaged} basis={basis} />
    </>
  );
}
