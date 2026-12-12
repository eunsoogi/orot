import { insertAbsentHealthObservations, type RecordMap } from '@orot/storage';
import { commitHealthKitChanges } from '../commitHealthKitChanges';
import { notifyOverviewHeartRateImportCommitted } from '../workoutImportEvents';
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
  recoveryRejection?: Error;
}) {
  let upserted = 0;
  const deleted = await commitHealthKitChanges(
    input.repository,
    async (writer, sql, beforeBatchInsert) => {
      input.assertCurrent();
      // A settings write can take effect while the native read or this write was queued.
      if (input.recoveryRejection) {
        await requireWorkoutAnchorRecovery(sql, input.recoveryRejection);
        input.assertCurrent();
      }
      let count = 0;
      // The first import usually contains only absent IDs. Match the normal
      // writer semantics for mixed/replayed pages, deletes, and their reports.
      const inserted =
        !input.deletedIds.size &&
        sql &&
        beforeBatchInsert &&
        (await insertAbsentHealthObservations(
          sql,
          input.candidates,
          async () => {
            input.assertCurrent();
            await beforeBatchInsert();
            input.assertCurrent();
          },
        ));
      if (inserted) upserted = input.candidates.length;
      else {
        for (const candidate of input.candidates) {
          const existing = await writer.get('health_observation', candidate.id);
          const next = preserveIngestedAt(existing, candidate);
          if (next !== existing) {
            await writer.put('health_observation', next);
            upserted++;
          }
        }
      }
      for (const id of input.deletedIds)
        if (await writer.delete('health_observation', id)) count++;
      if (input.cursorToCommit) {
        await writer.putSyncCheckpoint({
          key: input.checkpointKey,
          value: input.cursorToCommit,
          updatedAt: input.now(),
        });
      }
      input.assertCurrent();
      return count;
    },
  );
  if (
    input.feature === 'heartRate' &&
    input.cursorToCommit &&
    input.current?.() !== false &&
    deleted === 0 &&
    (upserted > 0 || input.deletedIds.size > 0)
  )
    notifyOverviewHeartRateImportCommitted();
  return { upserted, deleted };
}
