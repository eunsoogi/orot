import type { SyncCheckpoint } from '@orot/storage';
import type { HealthKitSampleChangesQuery } from '../types';
import { FeatureAnchorRecovery } from '../featureAnchorRecovery';
import {
  measureCommonObservationOperation,
  type SyncCommonObservationChangesOptions,
} from './syncOptions';

const PAGE_SIZE = 200;

/** Plain incremental and ordinary invalid-cursor reads share the existing
 * per-page measurement. Workout's distinct historical replay stays upstream. */
export function prepareObservedPageRead(
  options: SyncCommonObservationChangesOptions,
  checkpoint: SyncCheckpoint | null,
) {
  const { feature, repository, healthKit, instrumentation } = options;
  const recovery =
    feature === 'workouts'
      ? undefined
      : new FeatureAnchorRecovery(
          repository,
          feature,
          checkpoint,
          options.permissionPreviouslyRequested === true
            ? options.anchorRecoverySelection
            : undefined,
        );
  const read = (request: HealthKitSampleChangesQuery) =>
    measureCommonObservationOperation(instrumentation, 'query', () =>
      healthKit.querySampleChanges(request),
    );
  return {
    recovery,
    async query(cursor: string | null, page: number) {
      const request = {
        feature,
        sampleKind: feature,
        limit: PAGE_SIZE,
        cursor,
      };
      return recovery
        ? recovery.read(read, request, page)
        : { result: await read(request), cursor };
    },
  };
}
