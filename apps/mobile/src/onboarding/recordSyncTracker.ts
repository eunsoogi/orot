import type { SharedCalendarSyncOutcome } from '../calendar/sharedCalendarAutoSync';
import type { HealthKitAutoSyncResult } from '../healthkit/autoSync';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import { HEALTHKIT_SYNC_SCREEN_WAIT_MS } from '../healthkit/syncProgress';
import {
  countHealthSucceeded,
  hasTrackedHealthProgress,
} from './recordSyncAnnouncements';
import type {
  CalendarUnitState,
  RecordSyncScreenPort,
  SyncProgressViewState,
} from './recordSyncAuthorization';

/**
 * Tracks a single initial-sync attempt (or retry) against the shared HealthKit
 * progress stream and Calendar controller promise, emitting real unit counts,
 * preparing state, slow-wait transition, partial failure, or completion.
 */
export function startRecordSyncTracker({
  attempt,
  port,
  healthFeatures,
  healthPromise,
  calendarTracked,
  initialCalendarState,
  calendarPromise,
  ignoreInitialHealthProgress = false,
  reduceMotion,
  isActive,
  onProgress,
  onComplete,
}: {
  readonly attempt: number;
  readonly port: Pick<
    RecordSyncScreenPort,
    'getHealthKitProgress' | 'subscribeHealthKitProgress'
  >;
  readonly healthFeatures: readonly HealthKitAutoSyncFeature[];
  readonly healthPromise: Promise<HealthKitAutoSyncResult> | null;
  readonly calendarTracked: boolean;
  readonly initialCalendarState: CalendarUnitState;
  readonly calendarPromise: Promise<SharedCalendarSyncOutcome> | null;
  readonly ignoreInitialHealthProgress?: boolean;
  readonly reduceMotion: boolean;
  readonly isActive: () => boolean;
  readonly onProgress: (next: SyncProgressViewState) => void;
  readonly onComplete: () => void;
}): () => void {
  const healthSet = new Set(healthFeatures);
  const total = healthFeatures.length + (calendarTracked ? 1 : 0);
  let healthSettled = healthPromise === null;
  let healthResult: HealthKitAutoSyncResult = {
    status: 'complete',
    attemptedFeatures: [],
  };
  let calendarState: CalendarUnitState = initialCalendarState;
  let slow = false;
  let latestHealthProgress = ignoreInitialHealthProgress
    ? {
        phase: 'running' as const,
        features: [],
        succeededCount: 0,
        failedCount: 0,
      }
    : port.getHealthKitProgress();
  let completeTimer: ReturnType<typeof setTimeout> | null = null;
  let slowTimer: ReturnType<typeof setTimeout> | null = null;
  let unsubscribe: (() => void) | null = null;

  const emit = () => {
    if (!isActive()) return;
    const healthDoneCount =
      healthSettled && healthResult.status === 'complete'
        ? healthFeatures.length
        : countHealthSucceeded(latestHealthProgress, healthSet);
    const calendarDone = calendarState === 'synced' ? 1 : 0;
    const allSettled = healthSettled && calendarState !== 'pending';
    if (allSettled) {
      if (slowTimer) {
        clearTimeout(slowTimer);
        slowTimer = null;
      }
      const healthFailed =
        healthFeatures.length > 0 && healthResult.status === 'retryable';
      if (healthFailed || calendarState === 'failed') {
        onProgress({
          stage: 'partialFailure',
          slow: false,
          succeeded: Math.max(
            0,
            Math.min(healthDoneCount + calendarDone, total - 1),
          ),
          total,
          attempt,
        });
        return;
      }
      onProgress({
        stage: 'completed',
        slow: false,
        succeeded: total,
        total,
        attempt,
      });
      if (!completeTimer) {
        // Hold 100% briefly (<= 1s) so completion is visible before entering.
        completeTimer = setTimeout(onComplete, reduceMotion ? 400 : 600);
      }
      return;
    }
    const preparing =
      healthFeatures.length > 0 &&
      !healthSettled &&
      latestHealthProgress.phase === 'preparing' &&
      !hasTrackedHealthProgress(latestHealthProgress, healthSet) &&
      calendarState !== 'synced' &&
      calendarState !== 'failed';
    onProgress({
      stage: preparing ? 'preparing' : 'syncing',
      slow,
      succeeded: Math.min(healthDoneCount + calendarDone, total),
      total,
      attempt,
    });
  };

  if (healthPromise) {
    unsubscribe = port.subscribeHealthKitProgress(snapshot => {
      latestHealthProgress = snapshot;
      emit();
    });
    healthPromise
      .then(
        result => {
          healthResult = result;
        },
        () => {
          healthResult = { status: 'retryable', attemptedFeatures: [] };
        },
      )
      .finally(() => {
        healthSettled = true;
        emit();
      });
  }

  if (calendarPromise) {
    calendarPromise
      .then(
        outcome => {
          calendarState =
            outcome.status === 'synced'
              ? 'synced'
              : outcome.status === 'declined'
                ? 'none'
                : 'failed';
        },
        () => {
          calendarState = 'failed';
        },
      )
      .finally(emit);
  }

  slowTimer = setTimeout(() => {
    if (!isActive()) return;
    slow = true;
    emit();
  }, HEALTHKIT_SYNC_SCREEN_WAIT_MS);

  emit();

  return () => {
    unsubscribe?.();
    unsubscribe = null;
    if (slowTimer) clearTimeout(slowTimer);
    if (completeTimer) clearTimeout(completeTimer);
    slowTimer = null;
    completeTimer = null;
  };
}
