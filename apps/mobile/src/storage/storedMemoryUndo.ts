import { projectDefaultSavedMemory } from '@orot/agent-memory';
import type { SqlExecutor, SqlTransaction } from '@orot/storage';
import {
  withdrawnMemoryMarker,
  writeAgentMemoryWithdrawal,
} from './agentMemoryDeletionMarkers';
import { deleteAgentMemoryIn } from './agentMemoryExactDeletion';
import { quarantineMemory } from './agentMemoryParentQuarantine';
import { reviewedMemoryRevision } from './agentMemoryPeriodAttestation';
import {
  decodeAgentMemoryRecord,
  insertAgentMemoryRecord,
} from './agentMemoryStorageRecords';
import { authoredMemorySource } from './authoredMemoryRetirement';
import { authoredMemorySuppressionTable } from './authoredMemoryRetirementSchema';
import { savedMemoryChanges } from './savedMemorySources';
import { hasStorageTable } from './storageTableExists';
import {
  UserStatementSourceUnavailableError,
  assertUserStatementMemoryCurrent,
} from './userStatementMemoryGuards';

/** What proves the sources of a memory is bound to its ID. */
const proofs = [
  'memory_period_attestation',
  'memory_non_period_visit_attestation',
] as const;

/** One memory of the AI search as it was, and whether AI could use it. */
export type StoredMemoryCopy = {
  readonly record: string;
  readonly closed: boolean;
  readonly withdrawn: boolean;
  readonly quarantined: boolean;
  readonly proofs: Readonly<Partial<Record<(typeof proofs)[number], string>>>;
};

async function holds(
  tx: SqlExecutor,
  table: string,
  where: string,
  id: string,
) {
  if (!(await hasStorageTable(tx, table))) return false;
  const { rows } = await tx.execute(
    `SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`,
    [id],
  );
  return rows.length > 0;
}

/** Removes one memory as the Memory screen does, and returns what an undo needs. */
export async function takeStoredMemory(
  tx: SqlTransaction,
  id: string,
): Promise<StoredMemoryCopy> {
  const { rows } = await tx.execute(
    'SELECT record_json FROM agent_memory_records WHERE id = ?',
    [id],
  );
  const record = rows[0]?.record_json;
  if (typeof record !== 'string')
    throw new Error('The item is no longer stored.');
  const revision = reviewedMemoryRevision(decodeAgentMemoryRecord(record));
  const kept: Partial<Record<(typeof proofs)[number], string>> = {};
  for (const table of proofs) {
    if (!(await hasStorageTable(tx, table))) continue;
    const found = await tx.execute(
      `SELECT parents_json FROM ${table} WHERE memory_id = ? AND revision = ?`,
      [id, revision],
    );
    if (found.rows[0]) kept[table] = String(found.rows[0].parents_json);
  }
  const copy = {
    record,
    closed: await holds(tx, savedMemoryChanges, 'memory_id = ?', id),
    withdrawn: await holds(
      tx,
      'typed_deletion_markers',
      `${withdrawnMemoryMarker} AND source_id = ?`,
      id,
    ),
    quarantined: await holds(
      tx,
      'memory_parent_quarantine',
      'memory_id = ?',
      id,
    ),
    proofs: kept,
  };
  if (!(await deleteAgentMemoryIn(tx, id, record)))
    throw new Error('The item is no longer stored.');
  return copy;
}

/** Brings a memory back under a new ID, because the removal of the earlier one
 * stays recorded for everything that cited it. False when the message that it
 * quotes is gone: then nothing may be stored as a quote of it. */
export async function putBackStoredMemory(
  tx: SqlTransaction,
  copy: StoredMemoryCopy,
  id: string,
): Promise<boolean> {
  const record = { ...decodeAgentMemoryRecord(copy.record), id };
  try {
    await assertUserStatementMemoryCurrent(tx, record);
  } catch (error) {
    if (error instanceof UserStatementSourceUnavailableError) return false;
    throw error;
  }
  const saved = projectDefaultSavedMemory(record);
  const source = saved && authoredMemorySource(saved);
  if (source && (await hasStorageTable(tx, authoredMemorySuppressionTable)))
    await tx.execute(
      `DELETE FROM ${authoredMemorySuppressionTable} WHERE source_id = ? AND created_at = ?`,
      [source.id, source.createdAt],
    );
  await insertAgentMemoryRecord(tx, record);
  const revision = reviewedMemoryRevision(record);
  for (const table of proofs) {
    const parents = copy.proofs[table];
    if (parents)
      await tx.execute(`INSERT INTO ${table} VALUES (?, ?, ?)`, [
        id,
        revision,
        parents,
      ]);
  }
  if (copy.quarantined) await quarantineMemory(tx, record);
  if (copy.withdrawn) await writeAgentMemoryWithdrawal(tx, id);
  if (copy.closed)
    await tx.execute(
      `INSERT INTO ${savedMemoryChanges} (memory_id) VALUES (?) ON CONFLICT (memory_id) DO NOTHING`,
      [id],
    );
  return true;
}
