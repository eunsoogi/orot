import {
  STORAGE_TABLES,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { projectDefaultSavedMemory } from '@orot/agent-memory';
import {
  authoredMemorySource,
  retireAuthoredMemorySource,
} from './authoredMemoryRetirement';
import { memoryParentAvailable } from './agentMemoryParentQuarantine';
import {
  decodeAgentMemoryRecord,
  listRemovedAgentMemorySourceIds,
  referencesAnySource,
  listSupersededTranscriptRevisionIds,
} from './agentMemoryStorageRecords';
import {
  deletedSymptomIds,
  referencesDeletedSymptom,
} from './agentMemorySymptomQuarantine';
import {
  isExactAgentMemoryRetired,
  writeExactAgentMemoryDeletion,
} from './agentMemoryDeletionMarkers';
import { eraseRetiredAgentMemory } from './agentMemoryTextErasure';
import { eraseRetiredMemoryRecovery } from './retiredMemoryRecovery';
import { notifyCommittedAgentMemoryVisibility } from './agentMemoryVisibilityEvents';

export function isExactDeletableAgentMemory(
  row: NonNullable<ReturnType<typeof projectDefaultSavedMemory>>,
) {
  if (authoredMemorySource(row)) return true;
  const provenance = row.provenance;
  const references = provenance.sourceReferences ?? [];
  // Unreviewed/authored projections have their own source-deletion authority.
  // Bare historical IDs are not enough to admit a source-backed deletion.
  return (
    ['human_reviewed', 'user_confirmed'].includes(provenance.reviewState) &&
    provenance.sourceIds.every(
      id => references.filter(ref => ref.id === id).length === 1,
    ) &&
    references.every(
      ref =>
        provenance.sourceIds.includes(ref.id) &&
        (storedSourceKind(ref.kind) || ref.kind === 'manual_history'),
    )
  );
}

type Projected = NonNullable<ReturnType<typeof projectDefaultSavedMemory>>;
type ReferencedKind = keyof typeof STORAGE_TABLES;
function storedSourceKind(kind: string): kind is ReferencedKind {
  return Object.hasOwn(STORAGE_TABLES, kind);
}

async function exactMemoryParentsPresent(tx: SqlExecutor, memory: Projected) {
  if (authoredMemorySource(memory)) return true;
  for (const { id, kind } of memory.provenance.sourceReferences ?? []) {
    const sql =
      kind === 'manual_history'
        ? 'SELECT 1 FROM manual_history_entries h WHERE h.id = ? AND NOT EXISTS (SELECT 1 FROM manual_history_entries n WHERE n.supersedes_id = h.id)'
        : storedSourceKind(kind) &&
          `SELECT 1 FROM ${STORAGE_TABLES[kind].table} WHERE id = ?`;
    if (!sql || (await tx.execute(sql, [id])).rows.length !== 1) return false;
  }
  return true;
}

class PhysicalDeletionUnavailable extends Error {}

/** The same deletion as a step of a write that already runs. */
export async function deleteAgentMemoryIn(
  tx: SqlExecutor,
  id: string,
  serialized: string,
  requireCurrent: () => void = () => undefined,
  requirePhysical = false,
): Promise<boolean> {
  requireCurrent();
  const exact = await tx.execute(
    'SELECT record_json FROM agent_memory_records WHERE id = ? AND record_json = ?',
    [id, serialized],
  );
  if (exact.rows.length !== 1 || (await isExactAgentMemoryRetired(tx, id)))
    return false;
  const record = decodeAgentMemoryRecord(exact.rows[0]?.record_json);
  const projected = projectDefaultSavedMemory(record);
  if (record.id !== id) return false;
  // An exact admitted projection with unverifiable provenance is erased in
  // place: a physical deletion would trigger source cascades.
  let physical =
    !!projected &&
    isExactDeletableAgentMemory(projected) &&
    (await exactMemoryParentsPresent(tx, projected)) &&
    (await memoryParentAvailable(tx, record)) &&
    !referencesDeletedSymptom(record, await deletedSymptomIds(tx)) &&
    !referencesAnySource(record, await listSupersededTranscriptRevisionIds(tx));
  if (physical) {
    const removed = new Set(await listRemovedAgentMemorySourceIds(tx));
    physical = !removed.has(id) && !referencesAnySource(record, removed);
  }
  requireCurrent();
  if (physical && projected && authoredMemorySource(projected))
    physical = await retireAuthoredMemorySource(tx, projected);
  requireCurrent();
  if (requirePhysical && !physical) throw new PhysicalDeletionUnavailable();
  // Use the existing saved-Agent namespace, never a source-ID tombstone.
  await writeExactAgentMemoryDeletion(tx, id);
  requireCurrent();
  if (physical) {
    const deleted = await tx.execute(
      'DELETE FROM agent_memory_records WHERE id = ? AND record_json = ?',
      [id, serialized],
    );
    if (deleted.rowsAffected !== 1)
      throw new Error('Saved Memory revision did not delete exactly once.');
    // A running answer that read the row can still save it after this.
    await eraseRetiredMemoryRecovery(tx, id);
  } else
    // The row stays, so the text goes from it in this same transaction.
    await eraseRetiredAgentMemory(tx, id, serialized);
  requireCurrent();
  return true;
}

/** Delete only the admitted Memory snapshot. Existing dependency triggers may
 * retire derivatives of this exact row; original source rows are never written. */
export async function deleteExactAgentMemory(
  database: SqlDatabase,
  id: string,
  serialized: string,
  current: () => boolean,
  requirePhysical = false,
) {
  let changed = false;
  const requireCurrent = () => {
    if (!current()) throw new Error('Saved Memory deletion owner retired.');
  };
  try {
    await database.transaction(async tx => {
      changed = await deleteAgentMemoryIn(
        tx,
        id,
        serialized,
        requireCurrent,
        requirePhysical,
      );
    });
  } catch (error) {
    if (!(error instanceof PhysicalDeletionUnavailable)) throw error;
  }
  if (changed) notifyCommittedAgentMemoryVisibility(database);
  return changed;
}
