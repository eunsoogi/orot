import { attestNewMemoryPeriods } from './agentMemoryPeriodAttestation';
import { admitMemoryWriter } from './scopedCanonicalWriterIdentity';
import { agentMemoryDeleteSql } from './scopedCanonicalWriterStatements';
import { citedMemoryPeriods } from './citedMemoryPeriods';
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
  insertAgentMemoryRecord,
  listSupersededTranscriptRevisionIds,
} from './agentMemoryStorageRecords';
import { settleRemovedMemorySources } from './agentMemoryWithdrawal';
import { removedDerivedResults } from '../healthkit/removedDerivedResults';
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
            await attestNewMemoryPeriods(
              transaction,
              record,
              citedMemoryPeriods,
            );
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
        return { scopedFences };
      });
      await admitMemoryWriter(transaction, writes);
      await timeSqlWork(observe, 'batch-record-writes', async () => {
        for (const [id, record] of writes) {
          if (record)
            changed =
              (await insertAgentMemoryRecord(transaction, record)) || changed;
          else {
            const deleted = await transaction.execute(agentMemoryDeleteSql, [
              id,
            ]);
            changed = (deleted.rowsAffected ?? 0) > 0 || changed;
          }
        }
        // After the writes, so that a memory deleted here is not withdrawn first.
        const settled = await settleRemovedMemorySources(
          transaction,
          removedSourceIdsToAdd,
        );
        changed ||= settled.changed;
        committedMemoryIds.push(
          ...settled.deleted.filter(id => state.scopedFences?.has(id)),
        );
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
            true,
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
