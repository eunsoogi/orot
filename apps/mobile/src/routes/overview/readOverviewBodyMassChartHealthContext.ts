import type { SqlExecutor } from '@orot/storage';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import { readOverviewScopedQuantityChartHealthContext } from './readOverviewScopedQuantityChartHealthContext';

/** Keep the body-mass projection on the same calendar and raw display path. */
export function readOverviewBodyMassChartHealthContext(
  executor: SqlExecutor,
  window: HealthContextWindow,
) {
  return readOverviewScopedQuantityChartHealthContext(
    executor,
    window,
    'overview-body-mass',
  );
}
