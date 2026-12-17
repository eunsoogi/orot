import { workoutMetricReadState } from './overviewHeartReading';
import type { useOverviewDisplayState } from './useOverviewDisplayState';
import { loadOverviewCompatibilityProjection } from './useOverviewPendingTabRead';

export function overviewMetricReaders(first: boolean, quiet: boolean) {
  const { readIsolatedOverview: read, openLocalAgentMemoryDatabase } =
    require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
  return {
    read: (first ? read?.readInitial : quiet && read?.readCommitted) || read,
    compatibility: (now: Date, signal: AbortSignal) =>
      loadOverviewCompatibilityProjection(
        openLocalAgentMemoryDatabase,
        now,
        signal,
      ),
  };
}

export function overviewDisplayFacet(
  display: ReturnType<typeof useOverviewDisplayState>,
) {
  return {
    selection: display.selection,
    ...(display.widgets ? { widgets: display.widgets } : {}),
    metrics: display.metrics,
    ...(display.traceAttempt ? { traceAttempt: display.traceAttempt } : {}),
    ...(display.stepsStatus ? { stepsStatus: display.stepsStatus } : {}),
    quantityTruncated: display.quantityTruncated,
    ...(display.bloodPressureEmpty
      ? { bloodPressureEmpty: display.bloodPressureEmpty }
      : {}),
    state: display.state,
    ...(display.heart ? { heart: display.heart } : {}),
    save: display.save,
    ...display.workoutRecovery,
    workoutRead: workoutMetricReadState(
      display.heart?.workout,
      display.workoutRecovery.workoutRetryPending,
      display.heart?.retryWorkout &&
        display.heart.recoveryOwnerCurrent?.() !== false
        ? display.workoutRecovery.workoutRetry
        : undefined,
    ),
  };
}
