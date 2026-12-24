import { prepareObservedPageRead } from './observedPageRead';
import { tryWorkoutReadMetadataAnchor } from './tryStepAnchor';
import { commitObservedCommonPage } from './commitObservedCommonPage';
import { reportDerivedHeartRateShape as reportShape } from './derivedHeartRateShapeDiagnostic';
import { refreshRecentDiscreteHeartRate } from './refreshRecentDiscreteHeartRate';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import {
  commonObservationRecordId,
  mapCommonObservationSample,
  toCommonObservationRecord,
} from './mapper';
import {
  measureCommonObservationOperation,
  requireWorkoutAnchorRecovery,
  withCommittedWorkoutNotification,
  commonSyncResult as result,
  type CommonObservationSyncResult,
  type SyncCommonObservationChangesOptions,
} from './syncOptions';
import { serializeFeatureSync } from './syncSerialQueue';
import { healthImportLease } from '../healthImportRetirement';
import { rememberHealthKitAutoSyncRequest } from '../autoSyncCheckpoint';
import { resolveHealthKitSyncAuthorization } from '../syncAuthorization';
import { NativeWorkoutAnchorRejectedError } from '../sampleChangesValidation';
import type { HealthKitSampleChangesResult } from '../types';

export type {
  CommonObservationRepository,
  CommonObservationSyncResult,
  CommonObservationSyncStatus,
  SyncCommonObservationChangesOptions,
} from './syncOptions';

/** Serializes same-feature runs because screen navigation can remount an importer. */
export function syncCommonObservationChanges(
  options: SyncCommonObservationChangesOptions,
): Promise<CommonObservationSyncResult> {
  return serializeFeatureSync(options, () =>
    withCommittedWorkoutNotification(options, mark =>
      syncCommonObservationChangesExclusive(options, mark),
    ),
  );
}
/** Commits each complete native page before using its opaque cursor for the next one. */
async function syncCommonObservationChangesExclusive(
  options: SyncCommonObservationChangesOptions,
  markWorkout?: () => void,
): Promise<CommonObservationSyncResult> {
  const { feature, healthKit, repository, now } = options;
  // Observer invalidation may arrive while queued, during native read, or
  // before the transaction exits. Throw to leave the old anchor usable.
  const requireUncleared = healthImportLease();
  const assertCurrent = (confirmed = true) => {
    requireUncleared();
    if (!confirmed || options.operationCurrent?.() === false)
      throw new Error('HealthKit workout observation retired.');
  };
  assertCurrent();
  const authorization = await resolveHealthKitSyncAuthorization({
    permissionPreviouslyRequested: options.permissionPreviouslyRequested,
    authorization: options.authorization,
    requestAuthorization:
      'requestReadAuthorization' in healthKit
        ? () => healthKit.requestReadAuthorization(feature)
        : undefined,
    onRequestCompleted: options.rememberForAutoSync
      ? () =>
          measureCommonObservationOperation(
            options.instrumentation,
            'persist',
            () => rememberHealthKitAutoSyncRequest(repository, feature, now),
          )
      : undefined,
    missingRequestMessage:
      'A feature-scoped authorization result is required before sync.',
  });
  if (authorization && authorization.availability !== 'available') {
    return result(authorization.availability, 0, 0, 0, false);
  }
  if (authorization && authorization.requestStatus !== 'completed') {
    return result('unavailable', 0, 0, 0, false);
  }

  const checkpointKey = healthKitSampleChangesCheckpointKey(feature, feature);
  const savedCheckpoint = await repository.getSyncCheckpoint(checkpointKey);
  const previous = savedCheckpoint?.value ?? null;
  const { recovery: anchorRecovery, query } = prepareObservedPageRead(
    options,
    savedCheckpoint,
  );
  let replay =
    feature === 'workouts' &&
    options.replayWorkoutHistoryAfterReview &&
    previous !== null;
  let cursor = replay ? null : previous;
  let upserted = 0;
  let deleted = 0;
  let cursorAdvanced = false;
  let pageCount = 0;
  let recoveryRejection: Error | undefined;

  while (true) {
    if (options.confirmOperationCurrent)
      assertCurrent(await options.confirmOperationCurrent());
    if (recoveryRejection)
      await requireWorkoutAnchorRecovery(repository, recoveryRejection);
    assertCurrent();
    let page: HealthKitSampleChangesResult;
    try {
      const receipt = await query(cursor, pageCount);
      page = receipt.result;
      cursor = receipt.cursor;
    } catch (error) {
      if (
        replay ||
        pageCount !== 0 ||
        !(error instanceof NativeWorkoutAnchorRejectedError)
      )
        throw error;
      if (options.permissionPreviouslyRequested) recoveryRejection = error;
      // Restart once under the same owner checks and keep the stored anchor until replay completes.
      replay = true;
      cursor = null;
      continue;
    }
    if (options.confirmOperationCurrent)
      assertCurrent(await options.confirmOperationCurrent());
    else assertCurrent();
    if (page.status !== 'completed' || page.availability !== 'available') {
      return result(
        pageCount === 0 ? page.availability : 'partial',
        upserted,
        deleted,
        0,
        cursorAdvanced,
      );
    }
    if (page.hasMore && page.cursor === cursor) {
      throw new Error(
        'HealthKit returned a full observation page without advancing its cursor.',
      );
    }

    const ingestedAt = now();
    const mappings = page.addedSamples.map(sample =>
      mapCommonObservationSample(feature, sample),
    );
    const rejectedCount = mappings.filter(
      mapping => mapping.status === 'skipped',
    ).length;
    reportShape(feature, 'derived_mapped', mappings.length - rejectedCount);
    if (rejectedCount > 0) {
      // Do not advance past a sample this version cannot represent; a later app can retry it.
      return result(
        pageCount === 0 ? 'unsupportedData' : 'partial',
        upserted,
        deleted,
        rejectedCount,
        cursorAdvanced,
      );
    }

    const candidates = mappings.map(mapping => {
      if (mapping.status !== 'mapped') {
        throw new Error(
          'A validated HealthKit observation mapping changed unexpectedly.',
        );
      }
      return toCommonObservationRecord(mapping.observation, ingestedAt);
    });
    const candidateIds = new Set(candidates.map(record => record.id));
    if (candidateIds.size !== candidates.length) {
      throw new Error(
        'HealthKit returned duplicate common observation identifiers.',
      );
    }
    const deletedIds = new Set(
      page.deletedSampleIds.map(id => commonObservationRecordId(feature, id)),
    );
    if (
      deletedIds.size !== page.deletedSampleIds.length ||
      [...candidateIds].some(id => deletedIds.has(id))
    ) {
      throw new Error(
        'HealthKit returned conflicting common observation identifiers.',
      );
    }
    const nextCursor = page.cursor ?? cursor;
    const pageHasChanges = candidates.length > 0 || deletedIds.size > 0;
    if (pageHasChanges && nextCursor === cursor) {
      throw new Error(
        'HealthKit returned observation changes without advancing its cursor.',
      );
    }
    // Keep the old incremental anchor usable if a historical replay
    // fails mid-page; only a complete replay may replace it.
    const cursorToCommit = anchorRecovery?.active
      ? anchorRecovery.cursorForCommit(nextCursor, page.hasMore)
      : replay
        ? !page.hasMore && nextCursor !== previous
          ? nextCursor
          : null
        : nextCursor !== cursor
          ? nextCursor
          : null;
    const anchor =
      !replay &&
      !anchorRecovery?.active &&
      tryWorkoutReadMetadataAnchor(options, pageHasChanges, cursor, nextCursor);
    if ((pageHasChanges || cursorToCommit) && !(anchor && (await anchor))) {
      const committed = await measureCommonObservationOperation(
        options.instrumentation,
        'persist',
        () =>
          commitObservedCommonPage({
            repository,
            feature,
            candidates,
            deletedIds,
            cursorToCommit,
            checkpointKey,
            now,
            assertCurrent,
            current: options.operationCurrent,
            committedCurrent: options.committedWorkoutOwnerCurrent,
            recoveryRejection,
            anchorRecovery,
          }),
      );
      if (committed.upserted > 0) markWorkout?.();
      upserted += committed.upserted;
      deleted += committed.deleted;
    }

    reportShape(feature, 'derived_committed', candidates.length);
    cursor = nextCursor;
    cursorAdvanced ||= cursorToCommit !== null;
    pageCount += 1;
    if (!page.hasMore) {
      if (options.refreshDerivedSamples && savedCheckpoint) {
        upserted += await refreshRecentDiscreteHeartRate(
          options,
          options.refreshDerivedSamples,
        );
      }
      const status = upserted > 0 || deleted > 0 ? 'complete' : 'empty';
      return result(status, upserted, deleted, 0, cursorAdvanced);
    }
  }
}
