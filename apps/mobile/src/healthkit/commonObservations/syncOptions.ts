import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';
import { healthKitAutoSyncCheckpointKey } from '../autoSyncCheckpoint';
import { notifyWorkoutImportCommitted } from '../workoutImportEvents';
import type { RecordRepository, SqlExecutor } from '@orot/storage';
import type {
  HealthKitAuthorizationResult,
  HealthKitNativeModule,
} from '../types';
import type { CommonObservationFeature } from './types';

export type CommonObservationRepository = Pick<
  RecordRepository,
  'getSyncCheckpoint' | 'transaction'
>;

export type CommonObservationSyncStatus =
  | 'complete'
  | 'empty'
  | 'unavailable'
  | 'unsupportedFeature'
  | 'unsupportedPlatform'
  | 'unsupportedData'
  | 'partial';

export interface CommonObservationSyncResult {
  readonly status: CommonObservationSyncStatus;
  readonly readAuthorization: 'notObservable';
  readonly upserted: number;
  readonly deleted: number;
  readonly skipped: number;
  readonly cursorAdvanced: boolean;
}

export interface CommonObservationInstrumentation {
  query<T>(operation: () => Promise<T>): Promise<T>;
  persist<T>(operation: () => Promise<T>): Promise<T>;
}

/** Measures a sync phase without wrapping the repository identity used for serialization. */
export function measureCommonObservationOperation<T>(
  instrumentation: CommonObservationInstrumentation | undefined,
  phase: 'query' | 'persist',
  operation: () => Promise<T>,
): Promise<T> {
  if (!instrumentation) return operation();
  return phase === 'query'
    ? instrumentation.query(operation)
    : instrumentation.persist(operation);
}

/** A batch caller supplies authorization after consent; standalone sync requests one feature. */
interface SyncCommonObservationChangesSharedOptions {
  readonly feature: CommonObservationFeature;
  readonly repository: CommonObservationRepository;
  /** Optional owned observer lifetime, restrictive only. */
  readonly operationCurrent?: () => boolean;
  readonly confirmOperationCurrent?: () => Promise<boolean>;
  /** Canonical data authority for a committed wake, independent of a transient scene lease. */
  readonly committedWorkoutOwnerCurrent?: () => boolean;
  /** Observes phases without replacing the repository object used for its lock. */
  readonly instrumentation?: CommonObservationInstrumentation;
  readonly now: () => string;
  /** Revisit currently visible workouts after an explicit authorization review. */
  readonly replayWorkoutHistoryAfterReview?: boolean;
  /** The existing explicit import or the opted-in one-time automatic upgrade. */
  readonly refreshDerivedSamples?: HealthKitNativeModule['querySamples'];
  /** Exact previously chosen feature request; ordinary sync must never ask for access. */
  readonly derivedAutoSyncRequest?: string;
}

export type SyncCommonObservationChangesOptions =
  SyncCommonObservationChangesSharedOptions &
    (
      | {
          readonly authorization: HealthKitAuthorizationResult;
          readonly permissionPreviouslyRequested?: never;
          readonly rememberForAutoSync?: true;
          readonly healthKit: Pick<HealthKitNativeModule, 'querySampleChanges'>;
        }
      | {
          readonly authorization?: undefined;
          readonly permissionPreviouslyRequested: true;
          readonly rememberForAutoSync?: never;
          readonly healthKit: Pick<HealthKitNativeModule, 'querySampleChanges'>;
        }
      | {
          readonly authorization?: undefined;
          readonly permissionPreviouslyRequested?: false;
          readonly rememberForAutoSync?: true;
          readonly healthKit: Pick<
            HealthKitNativeModule,
            'requestReadAuthorization' | 'querySampleChanges'
          >;
        }
    );

/** Use the page transaction when checking whether a queued recovery write is still authorized. */
export async function requireWorkoutAnchorRecovery(
  reader: Pick<RecordRepository, 'getSyncCheckpoint'> | SqlExecutor | undefined,
  rejection: Error,
): Promise<void> {
  const key = healthKitAutoSyncCheckpointKey('workouts');
  const value =
    reader && 'getSyncCheckpoint' in reader
      ? (await reader.getSyncCheckpoint(key))?.value
      : (
          await reader?.execute(
            'SELECT value FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?',
            [key],
          )
        )?.rows[0]?.value;
  if (value !== 'requested') throw rejection;
}

export function commonSyncResult(
  status: CommonObservationSyncStatus,
  upserted: number,
  deleted: number,
  skipped: number,
  cursorAdvanced: boolean,
): CommonObservationSyncResult {
  return {
    status,
    readAuthorization: 'notObservable',
    upserted,
    deleted,
    skipped,
    cursorAdvanced,
  };
}

// An observer disappearing is not permission to address another database.
function canNotifyCommittedWorkout(
  options: SyncCommonObservationChangesOptions,
): boolean {
  try {
    const current =
      options.committedWorkoutOwnerCurrent ?? options.operationCurrent;
    return current ? current() === true : true;
  } catch {
    // Do not hide the original importer error or manufacture a wake.
    return false;
  }
}

/** A committed page survives ordinary cancellation, not a later local clear. */
export async function withCommittedWorkoutNotification(
  options: SyncCommonObservationChangesOptions,
  run: (mark?: () => void) => Promise<CommonObservationSyncResult>,
): Promise<CommonObservationSyncResult> {
  if (options.feature !== 'workouts') return run();
  let cleared = false;
  let committed = false;
  const unsubscribe = subscribeLocalDataClear(() => {
    cleared = true;
  });
  try {
    return await run(() => {
      committed = true;
    });
  } finally {
    unsubscribe();
    // Only the latest live data owner may publish the already committed mutation.
    if (committed && !cleared && canNotifyCommittedWorkout(options))
      notifyWorkoutImportCommitted();
  }
}
