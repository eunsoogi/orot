import type { SqlExecutor } from '@orot/storage';
import { overviewMetricWindow } from './overviewMetricWindow';
import { readOverviewStepsScope } from './selectedOverviewSnapshot';
import { makeOverviewStepReadPlan } from './overviewStepReadPlan';
import { projectOverviewDisplaySteps } from './overviewDisplaySteps';
import { captureOverviewStepsClock } from './overviewStepsClock';
import { readOverviewScopedQuantityChartHealthContext } from './readOverviewScopedQuantityChartHealthContext';

/** Rebuild only the ranking and packet buckets the current Steps widget uses.
 * The exact display scope is independently re-read on the protected borrower. */
export async function readOverviewStepsClockFacet(
  tx: SqlExecutor,
  now: Date,
  expected: string,
  current: () => boolean,
) {
  if (
    !current() ||
    (await readOverviewStepsScope(tx, now)) !== expected ||
    !current()
  )
    return;
  const window = overviewMetricWindow(now);
  const ranking = await readOverviewScopedQuantityChartHealthContext(
    tx,
    window,
    'overview-steps',
  );
  const steps = await projectOverviewDisplaySteps(
    tx,
    makeOverviewStepReadPlan(ranking),
  );
  return {
    metric: steps === 'partial-empty' ? undefined : (steps ?? undefined),
    empty: steps === 'partial-empty' ? steps : undefined,
    next: await captureOverviewStepsClock(tx, now, window.timeZone),
  };
}
