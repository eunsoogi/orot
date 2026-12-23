import type { FeatureAnchorRecovery } from '../featureAnchorRecovery';
import { insertAbsentHealthObservations, type RecordMap } from '@orot/storage';
import { overviewSleepStage } from '../../routes/overview/overviewSleepEpisode';
import type { CommittedSleepInterval } from '../../routes/overview/overviewSleepCommits';
import { measureHealthSyncOperation } from '../syncTimingDiagnostic';
import { preserveIngestedAt } from '../commonObservations/syncIdentity';
import { commitHealthKitChanges } from '../commitHealthKitChanges';
import { captureRecordsObservationCommit } from '../recordsObservationCommits';
import type { SleepSyncOptions } from './importer';
import { sleepAnalysisTypeIdentifier } from './types';

export async function commitSleepPage(
  options: SleepSyncOptions,
  candidates: readonly RecordMap['health_observation'][],
  deletedIds: readonly string[],
  advance: { nextCursor: string; key: string; at: string } | undefined,
  recovery?: FeatureAnchorRecovery,
) {
  let pageUpserted = 0;
  const intervals: CommittedSleepInterval[] = [];
  const records = captureRecordsObservationCommit(options.repository, 'sleep');
  const record = (row: RecordMap['health_observation'] | null) => {
    capture(row, intervals);
    records?.record(row);
  };
  const deleted = await measureHealthSyncOperation(options.measureCommit, () =>
    commitHealthKitChanges(
      options.repository,
      async (writer, sql, beforeBatchInsert) => {
        if (recovery?.active) await recovery.assertInTransaction(sql);
        let pageDeleted = 0;
        // All-new pages can use the canonical observation batch. Replays and
        // deletion pages retain the per-row provenance and invalidation path.
        const inserted =
          deletedIds.length === 0 &&
          sql &&
          beforeBatchInsert &&
          (await insertAbsentHealthObservations(
            sql,
            candidates,
            beforeBatchInsert,
          ));
        if (inserted) {
          pageUpserted = candidates.length;
          for (const candidate of candidates) record(candidate);
        } else {
          for (const candidate of candidates) {
            const existing = await writer.get(
              'health_observation',
              candidate.id,
            );
            const next = preserveIngestedAt(existing, candidate);
            if (next !== existing) {
              await writer.put('health_observation', next);
              pageUpserted += 1;
              record(existing);
              record(next);
            }
          }
        }
        for (const id of deletedIds) {
          if (await writer.delete('health_observation', id)) pageDeleted += 1;
        }
        recovery?.assertOwner();
        if (advance) {
          await writer.putSyncCheckpoint({
            key: advance.key,
            value: advance.nextCursor,
            updatedAt: advance.at,
          });
        }
        recovery?.assertOwner();
        return pageDeleted;
      },
      undefined,
      recovery?.active ? () => recovery.assertOwner() : undefined,
      undefined,
      records?.identity,
    ),
  );
  records?.publish();
  options.onOverviewCommit?.(intervals);
  return { upserted: pageUpserted, deleted };
}
/** Capture only a row eligible for the chart's existing asleep projection.
 * No ids, values, owner-independent events, or durable callback history. */
function capture(
  row: RecordMap['health_observation'] | null,
  target: CommittedSleepInterval[],
) {
  if (
    !row ||
    row.concept !== sleepAnalysisTypeIdentifier ||
    row.value.kind !== 'text' ||
    !overviewSleepStage(row.value.text) ||
    !row.endedAt
  )
    return;
  const start = Date.parse(row.effectiveAt),
    end = Date.parse(row.endedAt);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start)
    target.push({ start, end });
}
