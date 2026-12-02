import {
  readHealthObservationMonthQuantity,
  type HealthObservationMonthWindow,
  type HealthObservationQuantityBucket,
} from './healthObservationMonthQuantity';
import {
  readHealthObservationMonthSleep,
  type HealthObservationSleepBucket,
} from './healthObservationMonthSleep';
import { mergeHealthObservationMonthSteps } from './healthObservationMonthSteps';
import type { HealthObservationPageCategory } from './healthObservationPageFilter';
import type { SqlExecutor } from './sql';

export type HealthObservationMonthChart =
  | {
      readonly kind: 'quantity';
      readonly rows: readonly HealthObservationQuantityBucket[];
      readonly incomplete?: true;
    }
  | { readonly kind: 'sleep'; readonly rows: readonly HealthObservationSleepBucket[] };
export type HealthObservationMonthChartLoader = (
  category: Exclude<HealthObservationPageCategory, 'other'>,
  window: HealthObservationMonthWindow,
) => Promise<HealthObservationMonthChart>;

/** Return only measured chart summaries; no detail cursor or record payload. */
export async function readHealthObservationMonthChart(
  database: SqlExecutor,
  category: Parameters<HealthObservationMonthChartLoader>[0],
  window: HealthObservationMonthWindow,
): Promise<HealthObservationMonthChart> {
  if (category === 'sleep')
    return { kind: 'sleep', rows: await readHealthObservationMonthSleep(database, window) };
  const rows = await readHealthObservationMonthQuantity(database, category, window);
  return category === 'steps'
    ? { kind: 'quantity', ...(await mergeHealthObservationMonthSteps(database, window, rows)) }
    : { kind: 'quantity', rows };
}
