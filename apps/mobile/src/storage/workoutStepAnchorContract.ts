import {
  isRecordRepositoryForDatabase,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { bindTranscriptCorrectionVisibility } from './transcriptCorrectionVisibility';
import {
  stepAnchorConnection,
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
  const advance = repositories.get(repository);
  return advance
    ? () => advance({ kind: 'steps', previous, next, at: now() }, alwaysCurrent)
    : undefined;
}

/** The caller has already rejected native pages containing additions or deletions. */
export function tryAdvanceEmptyWorkoutAnchor(
  repository: object,
  previous: string | null,
  next: string,
  now: () => string,
  operationCurrent = alwaysCurrent,
) {
  const advance = repositories.get(repository);
  return advance
    ? () =>
        advance(
          { kind: 'workouts', previous, next, at: now() },
          operationCurrent,
        )
    : undefined;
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
