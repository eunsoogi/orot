import type { SqlExecutor } from '@orot/storage';
import { rawHealthQuantityTruncated } from '../../healthEvidence/healthContext/quantityQuery';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import { overviewMetricWindow } from './overviewMetricWindow';
import {
  captureOverviewBloodPressureClock,
  readOverviewBloodPressure,
} from './readOverviewBloodPressure';

/** Reproject the real paired pressures under the stock civil calendar, with
 * the same complete raw-quantity limit fact, not another quantity read. */
export async function readOverviewBloodPressureFacet(
  tx: SqlExecutor,
  now: Date,
) {
  const window = overviewMetricWindow(now);
  const pressure = await readOverviewBloodPressure(
    tx,
    {
      window,
      days: healthContextDays(window),
      limitations: rawHealthQuantityTruncated
        ? ['quantity_sensor_series_limit_reached']
        : [],
    },
    window,
  );
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return {
    metric: pressure.bloodPressure,
    empty: pressure.bloodPressureEmpty,
    next: await captureOverviewBloodPressureClock(tx, now, midnight),
  };
}
