import {
  storedWorkoutReadState,
  workoutMetricReadState,
} from './overviewHeartReading';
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

/** Withdraw a retired owner's paint in the reveal commit. The normal return
 * effect still owns cancellation and replacement; this check performs no I/O. */
export function overviewDisplayFacet(
  snapshot: ReturnType<typeof useOverviewDisplayState>,
) {
  const display: typeof snapshot = snapshot.ownerRetired
    ? {
        ...snapshot,
        metrics: {},
        traceAttempt: undefined,
        bloodPressureEmpty: undefined,
        stepsStatus: undefined,
        quantityTruncated: false,
        state: 'loading',
        heart: undefined,
        workoutAnswer: undefined,
        workoutRecovery: {},
      }
    : snapshot;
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
    workoutRead: storedWorkoutReadState(
      display.workoutAnswer,
      workoutMetricReadState(
        display.heart?.workout,
        display.workoutRecovery.workoutRetryPending,
        display.heart?.retryWorkout &&
          display.heart.recoveryOwnerCurrent?.() !== false
          ? display.workoutRecovery.workoutRetry
          : undefined,
      ),
    ),
  };
}
