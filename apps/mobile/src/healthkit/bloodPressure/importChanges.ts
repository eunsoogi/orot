import type { FeatureAnchorRecovery } from '../featureAnchorRecovery';
import { captureOverviewPointCommit } from '../../routes/overview/overviewPointCommits';
import { insertAbsentHealthObservations } from '@orot/storage';
import {
  measureHealthSyncOperation,
  type MeasureHealthSyncOperation,
} from '../syncTimingDiagnostic';
import { tryAdvanceSpecialEmptyObservationAnchor } from '../../storage/workoutStepAnchorContract';
import { commitHealthKitChanges } from '../commitHealthKitChanges';
import { captureRecordsObservationCommit } from '../recordsObservationCommits';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { mapBloodPressureCorrelation } from './mapper';
import {
  bloodPressureObservationId,
  type BloodPressureChangePage,
  type BloodPressureRepository,
  type BloodPressureSyncResult,
} from './types';

const components = ['systolic', 'diastolic'] as const;
export const BLOOD_PRESSURE_CHECKPOINT_KEY =
  healthKitSampleChangesCheckpointKey('bloodPressure', 'bloodPressure');

/** Commits one correlation page and its opaque cursor in the same database transaction. */
export async function applyBloodPressureChanges(
  repository: BloodPressureRepository,
  page: BloodPressureChangePage,
  previousCursor: string | null,
  now: () => string,
  measureCommit?: MeasureHealthSyncOperation,
  recovery?: FeatureAnchorRecovery,
): Promise<
  Pick<BloodPressureSyncResult, 'upserted' | 'deleted' | 'cursorAdvanced'>
> {
  const ingestedAt = now();
  const correlations = page.addedSamples.map(sample =>
    mapBloodPressureCorrelation(sample, ingestedAt),
  );
  const correlationIds = correlations.map(({ correlationId }) => correlationId);
  const deletedCorrelationIds = page.deletedSampleIds;
  if (
    new Set(correlationIds).size !== correlationIds.length ||
    new Set(deletedCorrelationIds).size !== deletedCorrelationIds.length ||
    deletedCorrelationIds.some(id => id.trim().length === 0) ||
    correlationIds.some(id => deletedCorrelationIds.includes(id))
  ) {
    throw new Error(
      'HealthKit returned conflicting blood-pressure correlation IDs.',
    );
  }

  const nextCursor = page.cursor ?? previousCursor;
  const persistedCursor = recovery?.active
    ? recovery.cursorForCommit(nextCursor, page.hasMore)
    : nextCursor;
  const cursorAdvanced =
    persistedCursor !== null &&
    (recovery?.active === true || persistedCursor !== previousCursor);
  if (
    correlations.length === 0 &&
    deletedCorrelationIds.length === 0 &&
    !cursorAdvanced
  ) {
    return { upserted: 0, deleted: 0, cursorAdvanced: false };
  }

  if (
    correlations.length === 0 &&
    deletedCorrelationIds.length === 0 &&
    cursorAdvanced &&
    persistedCursor !== null &&
    !recovery?.active
  ) {
    const advance = tryAdvanceSpecialEmptyObservationAnchor(
      repository,
      'bloodPressure',
      previousCursor,
      persistedCursor,
      () => ingestedAt,
    );
    if (advance && (await measureHealthSyncOperation(measureCommit, advance)))
      return { upserted: 0, deleted: 0, cursorAdvanced: true };
  }

  const receipt = captureOverviewPointCommit(repository);
  const records = captureRecordsObservationCommit(repository, 'bloodPressure');
  const capture = (
    row: Parameters<NonNullable<typeof records>['record']>[0],
  ) => {
    receipt?.record(row);
    records?.record(row);
  };
  let upserted = 0;
  let deleted = 0;
  await measureHealthSyncOperation(measureCommit, () =>
    commitHealthKitChanges(
      repository,
      async (writer, sql, beforeBatchInsert) => {
        if (recovery?.active) await recovery.assertInTransaction(sql);
        // Only complete new pairs are eligible; edits and retirement still use
        // the typed writer, which captures their exact previous row evidence.
        const inserted =
          deletedCorrelationIds.length === 0 &&
          correlations.every(
            ({ observations }) => observations.length === components.length,
          ) &&
          sql &&
          beforeBatchInsert &&
          (await insertAbsentHealthObservations(
            sql,
            correlations.flatMap(({ observations }) => observations),
            beforeBatchInsert,
          ));
        if (inserted) {
          upserted = correlations.length * components.length;
          for (const item of correlations)
            for (const row of item.observations) capture(row);
        } else {
          for (const correlation of correlations) {
            const expectedIds = new Set(
              correlation.observations.map(({ id }) => id),
            );
            for (const observation of correlation.observations) {
              const existing = await writer.get(
                'health_observation',
                observation.id,
              );
              const next = preserveIngestedAt(existing, observation);
              if (next !== existing) {
                await writer.put('health_observation', next);
                capture(existing);
                capture(next);
                upserted += 1;
              }
            }
            // A changed correlation with a missing component removes only that stale component row.
            for (const component of components) {
              const id = bloodPressureObservationId(
                correlation.correlationId,
                component,
              );
              if (
                !expectedIds.has(id) &&
                (await writer.delete('health_observation', id))
              ) {
                deleted += 1;
              }
            }
          }
        }

        for (const correlationId of deletedCorrelationIds) {
          for (const component of components) {
            if (
              await writer.delete(
                'health_observation',
                bloodPressureObservationId(correlationId, component),
              )
            ) {
              deleted += 1;
            }
          }
        }

        recovery?.assertOwner();
        if (cursorAdvanced && persistedCursor) {
          await writer.putSyncCheckpoint({
            key: BLOOD_PRESSURE_CHECKPOINT_KEY,
            value: persistedCursor,
            updatedAt: ingestedAt,
          });
        }
        recovery?.assertOwner();
        return deleted;
      },
      undefined,
      recovery?.active ? () => recovery.assertOwner() : undefined,
      undefined,
      records?.identity,
    ),
  );

  receipt?.publish();
  records?.publish();
  return { upserted, deleted, cursorAdvanced };
}

/** Replays retain their first ingestion timestamp while changed source values are refreshed. */
function preserveIngestedAt<T extends { readonly ingestedAt: string }>(
  existing: T | null,
  candidate: T,
): T {
  if (!existing) return candidate;
  const preserved = { ...candidate, ingestedAt: existing.ingestedAt };
  return JSON.stringify(preserved) === JSON.stringify(existing)
    ? existing
    : preserved;
}
