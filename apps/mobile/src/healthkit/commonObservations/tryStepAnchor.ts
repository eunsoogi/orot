import { tryAdvanceEmptyCommonObservationAnchor } from '../../storage/workoutStepAnchorContract';
import {
  measureCommonObservationOperation,
  type SyncCommonObservationChangesOptions,
} from './syncOptions';

export function tryWorkoutReadMetadataAnchor(
  options: SyncCommonObservationChangesOptions,
  pageHasChanges: boolean,
  previous: string | null,
  next: string | null,
) {
  if (
    pageHasChanges ||
    !next ||
    previous === next ||
    (options.feature === 'workouts' && options.replayWorkoutHistoryAfterReview)
  )
    return undefined;
  const advance = tryAdvanceEmptyCommonObservationAnchor(
    options.repository,
    options.feature,
    previous,
    next,
    options.now,
    options.operationCurrent,
  );
  return (
    advance &&
    measureCommonObservationOperation(
      options.instrumentation,
      'persist',
      advance,
    )
  );
}
