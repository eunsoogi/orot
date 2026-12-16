import type { SqlExecutor } from '@orot/storage';
import { withHealthContextCalendar } from '../../healthEvidence/healthContext/calendarReadScope';
import type { OverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { readHealthQuantityContext } from '../../healthEvidence/healthContext/quantityQuery';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';

/** Read one selected local quantity family on the canonical display calendar. */
export function readOverviewScopedQuantityChartHealthContext(
  executor: SqlExecutor,
  window: HealthContextWindow,
  family: 'overview-body-mass' | 'overview-workouts' | 'overview-steps',
): Promise<OverviewChartHealthContext> {
  return withHealthContextCalendar(undefined, async calendar => {
    const days = calendar.read(window);
    const result = await readHealthQuantityContext(
      executor,
      days,
      undefined,
      family,
      window.dataAvailableThrough,
      false,
      undefined,
      'overview-display',
    );
    return {
      window,
      days,
      quantities: result.series,
      sleep: [],
      limitations: result.truncated
        ? ['quantity_sensor_series_limit_reached']
        : [],
    };
  });
}
