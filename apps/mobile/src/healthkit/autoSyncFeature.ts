import type { PublishOverviewSleepCommit } from '../routes/overview/overviewSleepCommits';
import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import {
  beginHealthSyncPhaseTiming,
  measureHealthSyncOperation,
} from './syncTimingDiagnostic';
import type { HealthKitNativeModule } from './types';
import type { SqlDatabase } from '@orot/storage';
import type { CommonObservationRepository } from './commonObservations/syncOptions';
import { syncCommonObservationChanges } from './commonObservations/sync';
import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';
import { syncHealthKitBloodPressure } from './bloodPressure/sync';
import { syncHealthKitMedications } from './medications/importer';
import { notifyMedicationImportCommitted } from './medications/importCommitEvents';
import { syncHealthKitSleep } from './sleep/importer';
import { captureMedicationDoseRecoveryOwner } from './medications/doseAnchorRecovery';

export interface RunHealthKitAutoSyncOptions {
  readonly repository: CommonObservationRepository;
  readonly healthKit: Pick<HealthKitNativeModule, 'querySampleChanges'> &
    Partial<
      Pick<HealthKitNativeModule, 'queryMedicationDefinitions' | 'querySamples'>
    >;
  readonly now: () => string;
  readonly sleepImportCommit?: PublishOverviewSleepCommit | undefined;
  /** Retires only this owner’s Settings progress presentation. */
  readonly progressOwnerCurrent?: () => boolean;
  /** Positive, exact writer ownership for automatic medication wakeups only. */
  readonly medicationImportOwner?: () => SqlDatabase | undefined;
  /** Set by explicit medication access/re-import actions, never ordinary app foreground refresh. */
  readonly refreshMedicationDoseHistory?: boolean;
  /** Only an explicit completed workout authorization request can force a replay. */
  readonly replayWorkoutHistoryAfterReview?: boolean;
  /** A manual "sync again" tap: replay workout history only when the manual
   * replay window has elapsed, otherwise read workouts incrementally. */
  readonly manualWorkoutHistoryReplay?: boolean;
}

/** Work a request adds beyond an ordinary incremental read. */
export interface HealthKitAutoSyncDemand {
  replayWorkouts: boolean;
  refreshDoseHistory: boolean;
  /** Resolved to `replayWorkouts` when the workout turn begins, from the
   * stored time of the last completed replay. */
  replayWorkoutsIfDue?: boolean;
}

type SettledFeature = 'complete' | 'noChange' | 'retryable';

function committedResult(count: {
  upserted: number;
  deleted: number;
}): SettledFeature {
  return count.upserted > 0 || count.deleted > 0 ? 'complete' : 'noChange';
}

/** Compatibility for the existing direct medication tests/consumers. */
export async function syncHealthKitAutoSyncFeature(
  feature: HealthKitAutoSyncFeature,
  requestedAt: string,
  options: RunHealthKitAutoSyncOptions,
  demand: Readonly<HealthKitAutoSyncDemand>,
): Promise<boolean> {
  return (
    (await runHealthKitAutoSyncFeature(
      feature,
      requestedAt,
      options,
      demand,
    )) === 'retryable'
  );
}

/** Classifies only the results of the already-authorized read and commit. */
export async function runHealthKitAutoSyncFeature(
  feature: HealthKitAutoSyncFeature,
  requestedAt: string,
  options: RunHealthKitAutoSyncOptions,
  demand: Readonly<HealthKitAutoSyncDemand>,
): Promise<SettledFeature> {
  const timing = beginHealthSyncPhaseTiming();
  if (!timing)
    return syncFeature(
      feature,
      requestedAt,
      options,
      options.healthKit,
      demand,
      timing,
    );
  let pageReads = 0;
  const source = options.healthKit;
  const healthKit = {
    ...source,
    querySampleChanges: ((
      query: Parameters<typeof source.querySampleChanges>[0],
    ) => {
      pageReads += 1;
      return measureHealthSyncOperation(timing.query, () =>
        source.querySampleChanges(query),
      );
    }) as typeof source.querySampleChanges,
  };
  try {
    return await syncFeature(
      feature,
      requestedAt,
      options,
      healthKit,
      demand,
      timing,
    );
  } finally {
    timing.finish(feature, pageReads);
  }
}

async function syncFeature(
  feature: HealthKitAutoSyncFeature,
  requestedAt: string,
  options: RunHealthKitAutoSyncOptions,
  counted: RunHealthKitAutoSyncOptions['healthKit'],
  demand: Readonly<HealthKitAutoSyncDemand>,
  timing: ReturnType<typeof beginHealthSyncPhaseTiming>,
): Promise<SettledFeature> {
  const anchorRecoverySelection = {
    requestedAt,
    current: () => options.progressOwnerCurrent?.() !== false,
  };
  if (feature === 'bloodPressure') {
    const result = await syncHealthKitBloodPressure({
      healthKit: counted,
      permissionPreviouslyRequested: true,
      repository: options.repository,
      now: options.now,
      measureCommit: timing?.persist,
      anchorRecoverySelection,
    });
    return result.status === 'completed'
      ? committedResult(result)
      : 'retryable';
  }
  if (feature === 'sleep') {
    const result = await syncHealthKitSleep({
      onOverviewCommit: options.sleepImportCommit,
      healthKit: counted,
      repository: options.repository,
      now: options.now,
      measureCommit: timing?.persist,
      anchorRecoverySelection,
    });
    return result.status === 'completed'
      ? committedResult(result)
      : 'retryable';
  }
  if (feature === 'medications') {
    const queryMedicationDefinitions =
      options.healthKit.queryMedicationDefinitions;
    if (!queryMedicationDefinitions) return 'retryable';
    const doseRecoveryOwner = demand.refreshDoseHistory
      ? undefined
      : captureMedicationDoseRecoveryOwner(
          options.repository,
          requestedAt,
          options.progressOwnerCurrent,
        );
    // A persisted user request permits a query-only refresh without asking again.
    const result = await syncHealthKitMedications({
      healthKit: {
        queryMedicationDefinitions: timing
          ? function (this: typeof counted, limit: number) {
              return timing.query(() =>
                queryMedicationDefinitions.call(this, limit),
              );
            }
          : queryMedicationDefinitions,
        querySampleChanges: counted.querySampleChanges,
      },
      repository: options.repository,
      now: options.now,
      measureCommit: timing?.persist,
      refreshDoseHistory: demand.refreshDoseHistory,
      ...(doseRecoveryOwner && { doseRecoveryOwner }),
      ...(!demand.refreshDoseHistory && options.medicationImportOwner
        ? {
            onAutomaticUpsertsCommitted: () => {
              const owner = options.medicationImportOwner?.();
              if (owner) notifyMedicationImportCommitted(owner);
            },
          }
        : {}),
    });
    if (
      result.definitions.status !== 'completed' ||
      result.doseEvents.status !== 'completed'
    )
      return 'retryable';
    return committedResult({
      upserted: result.definitions.upserted + result.doseEvents.upserted,
      deleted: result.definitions.deleted + result.doseEvents.deleted,
    });
  }
  const querySamples = options.healthKit.querySamples;
  const result = await syncCommonObservationChanges({
    feature,
    healthKit: counted,
    permissionPreviouslyRequested: true,
    anchorRecoverySelection,
    repository: options.repository,
    now: options.now,
    ...(timing
      ? {
          instrumentation: {
            query: operation => operation(),
            persist: timing.persist,
          },
        }
      : {}),
    replayWorkoutHistoryAfterReview:
      feature === 'workouts' && demand.replayWorkouts,
    ...(querySamples &&
    (feature === 'restingHeartRate' || feature === 'walkingHeartRateAverage')
      ? {
          refreshDerivedSamples: timing
            ? (...args) =>
                timing.query(() => querySamples.apply(options.healthKit, args))
            : querySamples.bind(options.healthKit),
          derivedAutoSyncRequest: requestedAt,
        }
      : {}),
  });
  if (result.status !== 'complete' && result.status !== 'empty') {
    reportHealthImportDiagnostic('import_failed');
    return 'retryable';
  }
  return committedResult(result);
}
