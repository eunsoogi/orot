import {
  awaitIndependentReadSettlement,
  hasPendingWorkoutMetadata,
} from '../storage/protectedReadEpoch';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  sourceDeletionDetailsInDispatch,
  type LocalSourceDeletionOrigin,
} from '../storage/localDataClearEvents';
import {
  loadWorkoutPeriodCohort,
  type PeriodWorkout,
  type WorkoutPeriod,
} from './workoutPeriodCohort';
import { workoutReadDiagnostics } from './workoutReadDiagnostics';
import type { WorkoutPeriodResult } from './workoutPeriodNativeRead';
import type { HealthMetricReadState } from './healthMetricReadOwner';
import { recordsObservationCategory } from './recordsObservationChanges';

export type RecordsWorkoutMonthState = HealthMetricReadState<
  Extract<WorkoutPeriodResult, { status: 'available' }>
>;

function recordsWorkoutStorage() {
  return require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
}

export function openRecordsWorkoutDatabase() {
  return workoutReadDiagnostics('records').observe(
    'database',
    recordsWorkoutStorage().openLocalAgentMemoryDatabase,
  );
}

export function recordsWorkoutDatabaseOwner(database: SqlDatabase) {
  const storage = recordsWorkoutStorage();
  return () => storage.isCurrentLocalAgentMemoryDatabase(database);
}

/** Retry cannot introduce new authority. The visible month remains on its
 * original database and complete protected SQL cohort; its window and time
 * zone are fixed for as long as the reader is mounted. */
export type RecordsWorkoutRetryOwner = Readonly<{
  database: SqlDatabase;
  cohortWitness: string;
}>;

export function createRecordsWorkoutRetryOwner(
  database: SqlDatabase,
  cohort: readonly PeriodWorkout[],
): RecordsWorkoutRetryOwner {
  return { database, cohortWitness: JSON.stringify(cohort) };
}

/** The protected query emits the exact membership fields in stable order.
 * Conservatively reject any byte change rather than admitting new workouts. */
export function confirmRecordsWorkoutRetryCohort(
  owner: RecordsWorkoutRetryOwner,
  cohort: readonly PeriodWorkout[] | undefined,
  isCurrent: () => boolean,
  protectedDataAvailable: () => Promise<boolean | null | undefined>,
): Promise<boolean> {
  if (!cohort || owner.cohortWitness !== JSON.stringify(cohort)) {
    return Promise.resolve(false);
  }
  return confirmRecordsWorkoutRetryProtection(
    isCurrent,
    protectedDataAvailable,
  );
}

/** Recheck the original owner after a fresh protection witness, especially
 * where SQLite settlement or HealthKit's asynchronous reply may interrupt it.
 * The caller's predicate retains the guarded mutation generation through
 * both cohorts and synchronous publication; this witness is not authority. */
async function confirmRecordsWorkoutRetryProtection(
  isCurrent: () => boolean,
  protectedDataAvailable: () => Promise<boolean | null | undefined>,
): Promise<boolean> {
  return (
    isCurrent() && (await protectedDataAvailable()) === true && isCurrent()
  );
}

/** A Records month uses an inclusive SQL end but the native half-open range
 * needs the next millisecond. Reject the same malformed input as the reader. */
export function recordsWorkoutPeriodForWindow(
  fromInclusive: string,
  toInclusive: string,
): WorkoutPeriod | undefined {
  const end = Date.parse(toInclusive);
  const from = Date.parse(fromInclusive);
  if (!Number.isFinite(end) || !Number.isFinite(from) || !(from < end)) return;
  return { fromInclusive, toExclusive: new Date(end + 1).toISOString() };
}

/** Attested observations outside the workout and raw pulse cohort cannot
 * change its native quantities. Unknown facts and other versions retain
 * the existing conservative withdrawal. */
export function isUnrelatedRecordsWorkoutDeletion(
  ids?: ReadonlySet<string>,
  origin?: LocalSourceDeletionOrigin,
) {
  const details = sourceDeletionDetailsInDispatch();
  const records = details?.records;
  if (!ids || !records) return false;
  let needsOwnerProof = false;
  const unrelated = [...ids].every(id => {
    const row = records.get(id);
    return (
      row &&
      [row, ...(row.later ?? [])].every(version => {
        if (version.kind !== 'health_observation') return false;
        if (version.concept === 'step_count' || version.concept === 'body_mass')
          return true;
        const category = recordsObservationCategory(version.concept);
        if (
          !category ||
          category === 'workouts' ||
          category === 'heart_rate' ||
          (category === 'sleep'
            ? version.observationKind !== 'other'
            : version.observationKind !== 'measurement' ||
              version.numeric !== true)
        )
          return false;
        needsOwnerProof = true;
        return true;
      })
    );
  });
  return (
    unrelated &&
    (!needsOwnerProof ||
      (origin === 'healthkit' &&
        details?.healthKitRemovalOwner?.mayRefresh() === true))
  );
}

/** Keep enumeration and its diagnostics on the same Records database owner
 * before native dispatch and during the explicit Retry's final proof. */
export function bindRecordsWorkoutMonthCohort(
  database: SqlDatabase,
  period: WorkoutPeriod,
  current: () => boolean,
) {
  const repository = createRecordRepository(database);
  const trace = workoutReadDiagnostics('records');
  return () =>
    trace.observe(
      'cohort',
      () => loadWorkoutPeriodCohort(repository, period, current),
      current,
    );
}

export async function settleRecordsMetricWriter(
  database: Parameters<typeof hasPendingWorkoutMetadata>[0],
  current: () => boolean,
  signal: AbortSignal,
) {
  while (current() && hasPendingWorkoutMetadata(database)) {
    if (!(await awaitIndependentReadSettlement(database, 2_500, signal)))
      return false;
  }
  return current();
}
