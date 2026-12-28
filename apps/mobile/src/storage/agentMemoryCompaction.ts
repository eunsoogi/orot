import {
  quarantinedMemoryRecords,
  memoryParentAvailable,
} from './agentMemoryParentQuarantine';
import {
  assertUserStatementMemoryCurrent,
  UserStatementSourceUnavailableError,
} from './userStatementMemoryGuards';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { SqlTransaction } from '@orot/storage';
import {
  assertNoSourceReference,
  reconcileAgentMemoryRecords,
  listSupersededTranscriptRevisionIds,
  referencesAnySource,
} from './agentMemoryStorageRecords';
import { settleRemovedMemorySources } from './agentMemoryWithdrawal';
import { assertSafeSymptomCompaction } from './agentMemorySymptomQuarantine';

/** Compaction keeps quarantine rows intact and applies the existing source fences atomically. */
export async function compactAgentMemory(
  transaction: SqlTransaction,
  records: PersistedMemoryRecord[],
): Promise<boolean> {
  await assertSafeSymptomCompaction(transaction, records);
  // A row left out of `records` is deleted below. Withdraw what outlives its
  // source first, so that it is retained with the quarantined rows.
  await settleRemovedMemorySources(transaction);
  const quarantined = await quarantinedMemoryRecords(transaction);
  const removed = await transaction.execute(
    'SELECT source_id FROM agent_memory_removed_sources ORDER BY source_id',
  );
  const removedIds = new Set(
    removed.rows.flatMap(row =>
      typeof row.source_id === 'string' ? [row.source_id] : [],
    ),
  );
  const invalidated = await listSupersededTranscriptRevisionIds(transaction);
  for (const record of records)
    assertNoSourceReference(
      record,
      removedIds,
      'Memory cannot reference a source being or already removed.',
    );
  const current: PersistedMemoryRecord[] = [];
  for (const record of records) {
    if (
      referencesAnySource(record, invalidated) ||
      ((record.meta.provenance as { reviewState?: string } | undefined)
        ?.reviewState === 'user_stated' &&
        removedIds.has(record.id))
    )
      continue;
    try {
      if (!(await memoryParentAvailable(transaction, record))) continue;
      await assertUserStatementMemoryCurrent(transaction, record);
      current.push(record);
    } catch (error) {
      // Closing a cached Rememori engine must not compact a deleted original back in.
      if (!(error instanceof UserStatementSourceUnavailableError)) throw error;
    }
  }
  return reconcileAgentMemoryRecords(
    transaction,
    current,
    new Set(quarantined.map(record => record.id)),
  );
}
