import type { FeatureAnchorRecovery } from '../featureAnchorRecovery';
import { captureOverviewPointCommit } from '../../routes/overview/overviewPointCommits';
import {
  insertAbsentHealthObservations,
  readStoredRecordsByIds,
  type RecordMap,
} from '@orot/storage';
import { commitHealthKitChanges } from '../commitHealthKitChanges';
import { rowFacts } from '../healthKitRowCapture';
import { notifyOverviewHeartRateImportCommitted } from '../workoutImportEvents';
import {
  captureRecordsObservationCommit,
  recordsObservationAuthority,
} from '../recordsObservationCommits';
import { preserveIngestedAt } from './syncIdentity';
import {
  requireWorkoutAnchorRecovery,
  type CommonObservationRepository,
} from './syncOptions';
import type { CommonObservationFeature } from './types';

/** Publish only actual guarded native source changes after the anchored transaction.
 * A native HR deletion can affect workout quantities even when no mirror row exists.
 * A mirrored deletion already notifies all source consumers via the same commit.
 */
export async function commitObservedCommonPage(input: {
  repository: CommonObservationRepository;
  feature: CommonObservationFeature;
  candidates: readonly RecordMap['health_observation'][];
  deletedIds: ReadonlySet<string>;
  cursorToCommit: string | null;
  checkpointKey: string;
  now: () => string;
  assertCurrent: () => void;
  current?: () => boolean;
  committedCurrent?: () => boolean;
  recoveryRejection?: Error;
  anchorRecovery?: FeatureAnchorRecovery;
}) {
  const receipt =
    input.feature === 'steps' || input.feature === 'bodyMass'
      ? captureOverviewPointCommit(input.repository)
      : undefined;
  const mayRefresh = input.committedCurrent ?? input.current;
  const inserts = captureRecordsObservationCommit(
    input.repository,
    input.feature,
    mayRefresh,
  );
  let retiredPeriod = false;
  function noteEdit(
    previous: RecordMap['health_observation'],
    next: RecordMap['health_observation'],
  ) {
    // The existing removal receipt already wakes a period whose row identity changed.
    if (
      JSON.stringify(rowFacts('health_observation', previous)) !==
      JSON.stringify(rowFacts('health_observation', next))
    ) {
      retiredPeriod = true;
    } else if (
      JSON.stringify([
        previous.value,
        previous.heartRateSampleSummary,
        previous.provenance.source,
      ]) !==
      JSON.stringify([
        next.value,
        next.heartRateSampleSummary,
        next.provenance.source,
      ])
    ) {
      inserts?.record(next);
    }
  }
  const noteInsertion = (row: RecordMap['health_observation']) => {
    receipt?.record(row);
    inserts?.record(row);
  };
  let upserted = 0;
  const deleted = await commitHealthKitChanges(
    input.repository,
    async (writer, sql, beforeBatchInsert) => {
      input.assertCurrent();
      if (input.anchorRecovery?.active)
        await input.anchorRecovery.assertInTransaction(sql);
      // A settings write can take effect while the native read or this write was queued.
      if (input.recoveryRejection) {
        await requireWorkoutAnchorRecovery(sql, input.recoveryRejection);
        input.assertCurrent();
      }
      let count = 0;
      // The first import usually contains only absent IDs. Mixed, replayed, or
      // delete-bearing pages batch-load existing rows in one query so unchanged
      // replays skip per-row reads and absent subsets still batch-insert.
      const guardBatchInsert = async () => {
        input.assertCurrent();
        await beforeBatchInsert!();
        input.assertCurrent();
      };
      const inserted =
        !input.deletedIds.size &&
        sql &&
        beforeBatchInsert &&
        (await insertAbsentHealthObservations(
          sql,
          input.candidates,
          guardBatchInsert,
        ));
      if (inserted) {
        upserted = input.candidates.length;
        for (const row of input.candidates) noteInsertion(row);
      } else if (
        sql &&
        beforeBatchInsert &&
        input.candidates.length >= 2 &&
        new Set(input.candidates.map(candidate => candidate.id)).size ===
          input.candidates.length &&
        input.candidates.every(candidate => !input.deletedIds.has(candidate.id))
      ) {
        const existingById = await readStoredRecordsByIds(
          sql,
          'health_observation',
          input.candidates.map(candidate => candidate.id),
        );
        const absent: RecordMap['health_observation'][] = [];
        const changed: RecordMap['health_observation'][] = [];
        for (const candidate of input.candidates) {
          const existing = existingById.get(candidate.id) ?? null;
          if (!existing) {
            absent.push(candidate);
            continue;
          }
          const next = preserveIngestedAt(existing, candidate);
          if (next !== existing) {
            noteEdit(existing, next);
            changed.push(next);
            receipt?.record(existing);
          }
        }
        if (absent.length >= 2) {
          const batchInserted = await insertAbsentHealthObservations(
            sql,
            absent,
            guardBatchInsert,
          );
          if (!batchInserted) {
            for (const candidate of absent) {
              await writer.put('health_observation', candidate);
            }
          }
          upserted += absent.length;
        } else if (absent.length === 1) {
          await writer.put('health_observation', absent[0]!);
          upserted += 1;
        }
        // Modified existing rows still flow through writer.get + writer.put so
        // commitHealthKitChanges captures exact pre/post period facts.
        for (const row of absent) noteInsertion(row);
        for (const next of changed) {
          receipt?.record(next);
          await writer.get('health_observation', next.id);
          await writer.put('health_observation', next);
          upserted++;
        }
      } else {
        for (const candidate of input.candidates) {
          const existing = await writer.get('health_observation', candidate.id);
          const next = preserveIngestedAt(existing, candidate);
          if (next !== existing) {
            await writer.put('health_observation', next);
            if (existing) {
              noteEdit(existing, next);
              receipt?.record(existing);
              receipt?.record(next);
            } else noteInsertion(next);
            upserted++;
          }
        }
      }
      for (const id of input.deletedIds)
        if (await writer.delete('health_observation', id)) count++;
      input.anchorRecovery?.assertOwner();
      if (input.cursorToCommit) {
        await writer.putSyncCheckpoint({
          key: input.checkpointKey,
          value: input.cursorToCommit,
          updatedAt: input.now(),
        });
      }
      input.assertCurrent();
      input.anchorRecovery?.assertOwner();
      return count;
    },
    undefined,
    input.anchorRecovery?.active
      ? () => input.anchorRecovery!.assertOwner()
      : undefined,
    mayRefresh,
    inserts?.identity,
  );
  if (
    input.feature === 'heartRate' &&
    input.cursorToCommit &&
    input.current?.() !== false &&
    deleted === 0 &&
    (upserted > 0 || input.deletedIds.size > 0)
  )
    notifyOverviewHeartRateImportCommitted();
  receipt?.publish();
  // A removal covers only the charts that accepted it. Other current charts
  // can still need a new observation from the same committed page.
  if (recordsObservationAuthority(mayRefresh))
    inserts?.publish(
      Boolean(
        !retiredPeriod &&
        deleted === 0 &&
        input.feature === 'heartRate' &&
        input.cursorToCommit &&
        input.deletedIds.size,
      ),
    );
  return { upserted, deleted };
}
