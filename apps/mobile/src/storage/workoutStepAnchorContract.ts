import {
  isRecordRepositoryForDatabase,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import type { CommonObservationFeature } from '../healthkit/commonObservations/types';
import { bindTranscriptCorrectionVisibility } from './transcriptCorrectionVisibility';
import {
  stepAnchorConnection,
  assertExactWorkoutMetadataAnchor,
  type WorkoutReadMetadataWrite,
} from './workoutStepAnchorSql';

const repositories = new WeakMap<
  object,
  (
    write: WorkoutReadMetadataWrite,
    operationCurrent: () => boolean,
  ) => Promise<boolean>
>();
const alwaysCurrent = () => true;

/** Compare exact stock ownership; callers cannot select a different visible repository. */
function bindKnownStepAnchorRepository<T extends RecordRepository>(
  repository: T,
  database: SqlDatabase,
  current: () => boolean,
): T {
  const advance = stepAnchorConnection(database);
  if (advance)
    repositories.set(repository, (write, operationCurrent) => {
      const ownsWrite = () => current() && operationCurrent();
      return ownsWrite()
        ? advance(write, ownsWrite)
        : Promise.reject(new Error('HealthKit metadata owner expired.'));
    });
  return repository;
}

export function bindProtectedLocalRepositories(
  stock: RecordRepository,
  database: SqlDatabase,
  current: () => boolean,
) {
  if (!isRecordRepositoryForDatabase(stock, database)) return stock;
  return bindKnownStepAnchorRepository(
    bindTranscriptCorrectionVisibility(stock, database),
    database,
    current,
  );
}

export function tryAdvanceStepAnchor(
  repository: object,
  previous: string | null,
  next: string,
  now: () => string,
) {
  return tryAdvanceEmptyCommonObservationAnchor(
    repository,
    'steps',
    previous,
    next,
    now,
  );
}

export function tryAdvanceEmptyWorkoutAnchor(
  repository: object,
  previous: string | null,
  next: string,
  now: () => string,
  operationCurrent = alwaysCurrent,
) {
  return tryAdvanceEmptyCommonObservationAnchor(
    repository,
    'workouts',
    previous,
    next,
    now,
    operationCurrent,
  );
}

/** Only call for a stock anchored page with no additions or deletions.
 * The writer constructs the fixed key and compares its prior opaque cursor. */
export function tryAdvanceEmptyCommonObservationAnchor(
  repository: object,
  feature: CommonObservationFeature,
  previous: string | null,
  next: string,
  now: () => string,
  operationCurrent = alwaysCurrent,
) {
  const advance = repositories.get(repository);
  if (!advance) return;
  return async () => {
    const write = {
      kind: 'empty-common-observation-anchor' as const,
      feature,
      previous,
      next,
      at: now(),
    };
    assertExactWorkoutMetadataAnchor(write);
    return advance(write, operationCurrent);
  };
}

export function trySaveHealthKitRefreshStatus(
  repository: object,
  status: 'complete' | 'retryable',
  now: () => string,
) {
  const advance = repositories.get(repository);
  return advance?.(
    { kind: 'auto-sync-status', status, at: now() },
    alwaysCurrent,
  );
}
