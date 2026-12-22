import { attestNewMemoryPeriods } from './agentMemoryPeriodAttestation';
import { attestNonPeriodVisitMemory } from './nonPeriodVisitMemoryAttestation';
import {
  memoryParentAvailable,
  assertPriorMemoryAvailable,
} from './agentMemoryParentQuarantine';
import {
  assertUserStatementMemoryCurrent,
  setupUserStatementMemoryGuards,
} from './userStatementMemoryGuards';
import type { SqlDatabase } from '@orot/storage';
import { timeOwnedSqlTransaction, timeSqlWork } from '@orot/storage';
import type {
  AgentMemoryStorageAdapter,
  PersistedMemoryRecord,
  AgentMemorySourceCascade,
  AgentMemorySourceCascadeReceipt,
} from '@orot/agent-memory';
import {
  deletedSymptomIds,
  referencesDeletedSymptom,
} from './agentMemorySymptomQuarantine';
import {
  assertNoSourceReference,
  decodeAgentMemoryRecord,
  insertAgentMemoryRecord,
  listSupersededTranscriptRevisionIds,
  referencesAnySource,
} from './agentMemoryStorageRecords';
import { removedDerivedResults } from '../healthkit/removedDerivedResults';
import { markMemoryRemovedWithSource } from './memoryRemovedWithSource';
import { writeAgentMemoryDeletionMarkers } from './agentMemoryDeletionMarkers';
import {
  scopedMemoryCascadeFences,
  type ScopedMemoryCascade,
} from './scopedMemoryCascadeFences';

const allMemoryRows =
  'SELECT id, record_json FROM agent_memory_records ORDER BY id';

/** Commit memory changes and deletion fences atomically. */
export async function commitAgentMemoryWrites(
  database: SqlDatabase,
  writes: Map<string, PersistedMemoryRecord | null>,
  removedSourceIdsToAdd: Set<string>,
  removedKinds: Map<string, readonly string[] | undefined>,
  witness?: Parameters<AgentMemoryStorageAdapter['commitBatch']>[0],
  scopedCascade?: ScopedMemoryCascade,
  observe?: AgentMemorySourceCascade['observe'],
  captureDerivedWithdrawal = false,
) {
  let changed = false;
  const receipt: {
    derivedWithdrawal?: AgentMemorySourceCascadeReceipt['derivedWithdrawal'];
  } = {};
  const committedMemoryIds: string[] = [];
  await timeOwnedSqlTransaction(
    database,
    async transaction => {
      const derived = captureDerivedWithdrawal
        ? removedDerivedResults(transaction, 'exact')
        : undefined;
      await derived?.beforeWrite();
      const state = await timeSqlWork(observe, 'batch-state-read', async () => {
        if (
          [...writes.values()].some(
            record =>
              (record?.meta.provenance as { reviewState?: string } | undefined)
                ?.reviewState === 'user_stated',
          )
        )
          await setupUserStatementMemoryGuards(transaction);
        const removedResult = await transaction.execute(
          'SELECT source_id FROM agent_memory_removed_sources ORDER BY source_id',
        );
        const removedSourceIds = new Set(
          removedResult.rows.flatMap(row =>
            typeof row.source_id === 'string' ? [row.source_id] : [],
          ),
        );
        const snapshot = scopedCascade?.candidates.size
          ? await transaction.execute(allMemoryRows)
          : undefined;
        const scopedFences =
          scopedCascade && snapshot
            ? scopedMemoryCascadeFences(
                snapshot.rows,
                scopedCascade,
                removedSourceIdsToAdd,
              )
            : undefined;
        for (const id of scopedFences ?? []) {
          removedSourceIdsToAdd.add(id);
          removedKinds.set(id, undefined);
        }
        for (const sourceId of removedSourceIdsToAdd)
          removedSourceIds.add(sourceId);
        const invalidatedSourceIds =
          await listSupersededTranscriptRevisionIds(transaction);
        const removedSymptoms = await deletedSymptomIds(transaction);
        for (const record of writes.values()) {
          if (record) {
            await assertUserStatementMemoryCurrent(transaction, record);
            await assertPriorMemoryAvailable(transaction, record);
            await attestNewMemoryPeriods(transaction, record);
            if (!(await memoryParentAvailable(transaction, record)))
              throw new Error('The reviewed memory parent is unavailable.');
            if (referencesDeletedSymptom(record, removedSymptoms))
              throw new Error('Memory cannot reference a deleted symptom.');
            assertNoSourceReference(
              record,
              removedSourceIds,
              'Memory cannot reference a source being or already removed.',
            );
            assertNoSourceReference(
              record,
              invalidatedSourceIds,
              'Memory cannot reference a superseded transcript revision.',
            );
          }
        }
        const records =
          removedSourceIdsToAdd.size > 0 || invalidatedSourceIds.size > 0
            ? (snapshot ?? (await transaction.execute(allMemoryRows)))
            : undefined;
        return {
          records,
          scopedFences,
          removedSymptoms,
          removedSourceIds,
          invalidatedSourceIds,
        };
      });
      await timeSqlWork(observe, 'batch-record-writes', async () => {
        const {
          records,
          scopedFences,
          removedSymptoms,
          removedSourceIds,
          invalidatedSourceIds,
        } = state;
        if (records) {
          for (const row of records.rows) {
            const record = decodeAgentMemoryRecord(row.record_json);
            // A separately requested source deletion still owns its existing hard-delete boundary.
            if (
              referencesDeletedSymptom(record, removedSymptoms) &&
              !referencesAnySource(record, removedSourceIdsToAdd)
            )
              continue;
            if (
              referencesAnySource(record, removedSourceIds) ||
              referencesAnySource(record, invalidatedSourceIds)
            ) {
              // Only a source removal has a scoped cascade. Its memories go as
              // part of the record, which the saved reports outlive.
              if (
                scopedCascade &&
                referencesAnySource(record, removedSourceIdsToAdd)
              )
                await markMemoryRemovedWithSource(transaction, record.id);
              const deleted = await transaction.execute(
                'DELETE FROM agent_memory_records WHERE id = ?',
                [record.id],
              );
              if ((deleted.rowsAffected ?? 0) > 0) {
                changed = true;
                if (scopedFences?.has(record.id))
                  committedMemoryIds.push(record.id);
              }
            }
          }
        }
        for (const [id, record] of writes) {
          if (record)
            changed =
              (await insertAgentMemoryRecord(transaction, record)) || changed;
          else {
            const deleted = await transaction.execute(
              'DELETE FROM agent_memory_records WHERE id = ?',
              [id],
            );
            changed = (deleted.rowsAffected ?? 0) > 0 || changed;
          }
        }
        if (witness)
          await attestNonPeriodVisitMemory(
            transaction,
            writes.get(witness.recordId),
            witness.context,
          );
      });
      changed =
        (await timeSqlWork(observe, 'batch-fence-writes', () =>
          writeAgentMemoryDeletionMarkers(
            transaction,
            removedSourceIdsToAdd,
            removedKinds,
          ),
        )) || changed;
      if (derived && changed) {
        await derived.collect();
        const artifactIds = derived.artifactIds();
        const summaryIds = derived.summaryIds();
        if (artifactIds?.size || summaryIds?.size)
          receipt.derivedWithdrawal = {
            ...(artifactIds && { artifactIds }),
            ...(summaryIds && { summaryIds }),
          };
      }
    },
    observe &&
      ((phase, event) => {
        if (phase !== 'body')
          observe(
            phase === 'admission' ? 'batch-admission' : 'batch-settlement',
            event,
          );
      }),
  );
  return { changed, committedMemoryIds, ...receipt };
}
