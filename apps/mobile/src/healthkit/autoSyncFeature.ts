import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import { reportHealthSyncTiming } from './syncTimingDiagnostic';
import type { HealthKitNativeModule } from './types';
import type { CommonObservationRepository } from './commonObservations/syncOptions';
import { syncCommonObservationChanges } from './commonObservations/sync';
import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';
import { syncHealthKitBloodPressure } from './bloodPressure/sync';
import { syncHealthKitMedications } from './medications/importer';
import { syncHealthKitSleep } from './sleep/importer';

export interface RunHealthKitAutoSyncOptions {
  readonly repository: CommonObservationRepository;
  readonly healthKit: Pick<HealthKitNativeModule, 'querySampleChanges'> &
    Partial<
      Pick<HealthKitNativeModule, 'queryMedicationDefinitions' | 'querySamples'>
    >;
  readonly now: () => string;
  /** Set by explicit medication access/re-import actions, never ordinary app foreground refresh. */
  readonly refreshMedicationDoseHistory?: boolean;
  /** Only an explicit completed workout authorization request can start a replay. */
  readonly replayWorkoutHistoryAfterReview?: boolean;
}

/** Work a request adds beyond an ordinary incremental read. */
export interface HealthKitAutoSyncDemand {
  replayWorkouts: boolean;
  refreshDoseHistory: boolean;
}

/** Reads one requested category and reports whether it should be retried. */
export async function syncHealthKitAutoSyncFeature(
  feature: HealthKitAutoSyncFeature,
  requestedAt: string,
  options: RunHealthKitAutoSyncOptions,
  demand: Readonly<HealthKitAutoSyncDemand>,
): Promise<boolean> {
  const started = Date.now();
  let pageReads = 0;
  const source = options.healthKit;
  const healthKit = {
    ...source,
    querySampleChanges: ((
      query: Parameters<typeof source.querySampleChanges>[0],
    ) => {
      pageReads += 1;
      return source.querySampleChanges(query);
    }) as typeof source.querySampleChanges,
  };
  try {
    return await syncFeature(feature, requestedAt, options, healthKit, demand);
  } finally {
    reportHealthSyncTiming({
      kind: 'feature',
      feature,
      durationMs: Date.now() - started,
      pageReads,
    });
  }
}

async function syncFeature(
  feature: HealthKitAutoSyncFeature,
  requestedAt: string,
  options: RunHealthKitAutoSyncOptions,
  counted: RunHealthKitAutoSyncOptions['healthKit'],
  demand: Readonly<HealthKitAutoSyncDemand>,
): Promise<boolean> {
  if (feature === 'bloodPressure') {
    const result = await syncHealthKitBloodPressure({
      healthKit: counted,
      permissionPreviouslyRequested: true,
      repository: options.repository,
      now: options.now,
    });
    return result.status !== 'completed';
  }
  if (feature === 'sleep') {
    const result = await syncHealthKitSleep({
      healthKit: counted,
      repository: options.repository,
      now: options.now,
    });
    return result.status !== 'completed';
  }
  if (feature === 'medications') {
    const queryMedicationDefinitions =
      options.healthKit.queryMedicationDefinitions;
    if (!queryMedicationDefinitions) return true;
    // A persisted user request permits a query-only refresh without asking again.
    const result = await syncHealthKitMedications({
      healthKit: {
        queryMedicationDefinitions,
        querySampleChanges: counted.querySampleChanges,
      },
      repository: options.repository,
      now: options.now,
      refreshDoseHistory: demand.refreshDoseHistory,
    });
    return (
      result.definitions.status !== 'completed' ||
      result.doseEvents.status !== 'completed'
    );
  }
  const querySamples = options.healthKit.querySamples;
  const result = await syncCommonObservationChanges({
    feature,
    healthKit: counted,
    permissionPreviouslyRequested: true,
    repository: options.repository,
    now: options.now,
    replayWorkoutHistoryAfterReview:
      feature === 'workouts' && demand.replayWorkouts,
    ...(querySamples &&
    (feature === 'restingHeartRate' || feature === 'walkingHeartRateAverage')
      ? {
          refreshDerivedSamples: querySamples.bind(options.healthKit),
          derivedAutoSyncRequest: requestedAt,
        }
      : {}),
  });
  if (result.status !== 'complete' && result.status !== 'empty') {
    reportHealthImportDiagnostic('import_failed');
    return true;
  }
  return false;
}
