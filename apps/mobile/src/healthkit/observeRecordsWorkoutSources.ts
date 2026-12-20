import { observeHealthMetricSources } from './observeHealthMetricSources';
import { recordsChartImportScope } from './recordsObservationCommits';
import { isUnrelatedRecordsWorkoutDeletion } from './recordsWorkoutMonthScope';
import type { LocalSourceDeletionOrigin } from '../storage/localDataClearEvents';

/** Translate only admitted workout source changes into chart invalidation. */
function observeRecordsWorkoutSources(input: {
  clear: () => void;
  reload: (
    cause: 'sourceCommit' | 'sourceOwnerInvalid',
    read?: boolean,
  ) => void;
  withdraw: (
    origin: LocalSourceDeletionOrigin,
    reload: () => void,
  ) => boolean | null;
  discard: () => void;
  subscribe: (
    listener: () => void,
    retire: (foreground: boolean) => void,
  ) => () => void;
}) {
  return observeHealthMetricSources({
    clear: input.clear,
    committed: () =>
      input.subscribe(
        () => input.reload('sourceCommit'),
        foreground => input.reload('sourceOwnerInvalid', foreground),
      ),
    affects: (ids, origin) => !isUnrelatedRecordsWorkoutDeletion(ids, origin),
    withdraw: input.withdraw,
    discard: input.discard,
    remove: read => input.reload('sourceOwnerInvalid', read),
  });
}

export function recordsWorkoutImports(
  fromInclusive: string,
  toInclusive: string,
) {
  const scope = recordsChartImportScope('workout_heart_rate', {
    fromInclusive,
    toInclusive,
  });
  return {
    bind: scope.bindDatabase,
    take: scope.take,
    discard: scope.discard,
    mayDispatch: scope.mayDispatch,
    observe(
      input: Omit<
        Parameters<typeof observeRecordsWorkoutSources>[0],
        'subscribe' | 'withdraw' | 'discard'
      >,
    ) {
      return observeRecordsWorkoutSources({
        ...input,
        subscribe: scope.subscribe,
        withdraw: scope.withdraw,
        discard: scope.discard,
      });
    },
  };
}
