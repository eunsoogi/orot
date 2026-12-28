import type { SqlExecutor } from '@orot/storage';
import { memoryPeriodIds } from './agentMemoryPeriodAttestation';
import { memoryParentAvailable } from './agentMemoryParentQuarantine';
import { decodeAgentMemoryRecord } from './agentMemoryStorageRecords';
import { unusableAgentMemoryIds } from './savedMemorySourceState';

/** The health periods that a question took over from the memories it cites. The
 * question itself proves none of them: only a memory that AI can still use, and
 * that has proof of its own, does. A question holds every source ID of a memory
 * that it cites. */
export async function citedMemoryPeriods(
  tx: SqlExecutor,
  sourceIds: readonly string[],
): Promise<string[]> {
  const { rows: tables } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memory_period_attestation'",
  );
  if (!tables.length) return [];
  const { rows } = await tx.execute(
    'SELECT record_json FROM agent_memory_records WHERE id IN (SELECT memory_id FROM memory_period_attestation)',
  );
  const held = new Set(sourceIds);
  const unusable = await unusableAgentMemoryIds(tx);
  const periods: string[] = [];
  for (const row of rows) {
    const record = decodeAgentMemoryRecord(row.record_json);
    const { sourceIds: own } = record.meta.provenance as {
      readonly sourceIds: readonly string[];
    };
    if (
      own.every(id => held.has(id)) &&
      !unusable.has(record.id) &&
      (await memoryParentAvailable(tx, record))
    )
      periods.push(...memoryPeriodIds(record));
  }
  return periods;
}
