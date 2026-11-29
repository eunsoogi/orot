import {
  tryAdvanceEmptyWorkoutAnchor,
  tryAdvanceStepAnchor,
} from '../../storage/workoutStepAnchorContract';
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
  if (pageHasChanges || !next || previous === next) return undefined;
  const advance =
    options.feature === 'steps'
      ? tryAdvanceStepAnchor(options.repository, previous, next, options.now)
      : options.feature === 'workouts' &&
          !options.replayWorkoutHistoryAfterReview
        ? tryAdvanceEmptyWorkoutAnchor(
            options.repository,
            previous,
            next,
            options.now,
            options.operationCurrent,
          )
        : undefined;
  return (
    advance &&
    measureCommonObservationOperation(
      options.instrumentation,
      'persist',
      advance,
    )
  );
}
