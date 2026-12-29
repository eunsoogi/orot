import type { AggregateSyncStatusOrder } from '../healthkit/aggregateSyncStatusOrder';
import { bindOverviewPointCommitOwner } from '../routes/overview/overviewPointCommits';
import { bindRecordsObservationImportOwner } from '../healthkit/recordsObservationCommits';
import { agentMemoryDatabaseFacade } from './agentMemoryDatabaseFacade';
import { areHealthImportsOff } from '../healthkit/healthImportRetirement';
import { reportHealthImportDiagnostic } from '../healthkit/healthImportDiagnostic';
import {
  isRecordRepositoryForDatabase,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import type { CommonObservationFeature } from '../healthkit/commonObservations/types';
import { bindTranscriptCorrectionVisibility } from './transcriptCorrectionVisibility';
import {
  stepAnchorConnection,
  validateWorkoutMetadataAnchor,
  assertDerivedInspectionMetadata,
  type DerivedInspectionStamp,
  type SpecialEmptyObservationAnchor,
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
      const ownsWrite = () =>
        current() && operationCurrent() && !areHealthImportsOff();
      if (ownsWrite()) return advance(write, ownsWrite);
      // The repository can retire before the writer is reached.
      if (write.kind === 'auto-sync-status')
        reportHealthImportDiagnostic('status_write_owner');
      return Promise.reject(new Error('HealthKit metadata owner expired.'));
    });
  return repository;
}

export function bindProtectedLocalRepositories(
  stock: RecordRepository,
  database: SqlDatabase,
  current: () => boolean,
) {
  if (!isRecordRepositoryForDatabase(stock, database)) return stock;
  const repository = bindTranscriptCorrectionVisibility(stock, database);
  const facade = agentMemoryDatabaseFacade(database);
  bindOverviewPointCommitOwner(repository, facade, current);
  bindRecordsObservationImportOwner(repository, facade, current);
  return bindKnownStepAnchorRepository(repository, database, current);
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
  return tryAdvanceEmptyAnchor(
    repository,
    { kind: 'empty-common-observation-anchor', feature },
    previous,
    next,
    now,
    operationCurrent,
  );
}

/** Special importers have distinct fixed keys; their caller must prove an empty non-replay page. */
export function tryAdvanceSpecialEmptyObservationAnchor(
  repository: object,
  feature: SpecialEmptyObservationAnchor,
  previous: string | null,
  next: string,
  now: () => string,
) {
  return tryAdvanceEmptyAnchor(
    repository,
    { kind: 'empty-special-observation-anchor', feature },
    previous,
    next,
    now,
    alwaysCurrent,
  );
}

function tryAdvanceEmptyAnchor(
  repository: object,
  scope:
    | Pick<
        Extract<
          WorkoutReadMetadataWrite,
          { kind: 'empty-common-observation-anchor' }
        >,
        'kind' | 'feature'
      >
    | Pick<
        Extract<
          WorkoutReadMetadataWrite,
          { kind: 'empty-special-observation-anchor' }
        >,
        'kind' | 'feature'
      >,
  previous: string | null,
  next: string,
  now: () => string,
  operationCurrent: () => boolean,
) {
  const advance = repositories.get(repository);
  if (!advance) return;
  return async () => {
    const write = { ...scope, previous, next, at: now() };
    validateWorkoutMetadataAnchor(write);
    return advance(write, operationCurrent);
  };
}

export function trySaveHealthKitRefreshStatus(
  repository: object,
  status: 'complete' | 'retryable',
  now: () => string,
  current = alwaysCurrent,
  order?: AggregateSyncStatusOrder,
) {
  const advance = repositories.get(repository);
  return advance?.(
    { kind: 'auto-sync-status', status, at: now(), order },
    current,
  );
}

/** A positive owned marker does not assert that derived HealthKit data changed. */
export function trySaveEmptyDerivedInspection(
  repository: object,
  input: Omit<DerivedInspectionStamp, 'kind'>,
  operationCurrent: () => boolean,
) {
  const advance = repositories.get(repository);
  if (!advance) return;
  const write = {
    ...input,
    prior: input.prior && { ...input.prior },
    kind: 'empty-derived-inspection' as const,
  };
  return async () => {
    assertDerivedInspectionMetadata(write);
    return advance(write, operationCurrent);
  };
}
