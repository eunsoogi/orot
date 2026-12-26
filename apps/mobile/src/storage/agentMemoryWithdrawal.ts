import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { projectDefaultSavedMemory } from '@orot/agent-memory';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import {
  exactMemoryMarker,
  withdrawnMemoryMarker,
  writeAgentMemoryDeletionMarkers,
  writeAgentMemoryWithdrawal,
} from './agentMemoryDeletionMarkers';
import {
  decodeAgentMemoryRecord,
  referencesAnySource,
} from './agentMemoryStorageRecords';
import {
  deletedSymptomIds,
  referencesDeletedSymptom,
} from './agentMemorySymptomQuarantine';
import {
  hasSavedMemorySources,
  maybeOverClosedSource,
  memoriesOverClosedSources,
  recordMemoriesOverClosedSources,
  savedMemoryClosed,
} from './savedMemorySourceState';
import {
  memoryParentAvailable,
  memoryParentQuarantineSources,
  quarantineMemory,
  setupMemoryParentQuarantine,
} from './agentMemoryParentQuarantine';

const citesRemoved = `EXISTS (
      SELECT 1 FROM json_each(CASE WHEN json_valid(m.record_json) THEN m.record_json ELSE '{}' END, '$.meta.provenance.sourceIds') cited
      WHERE cited.type = 'text' AND (cited.value IN (SELECT value FROM json_each(?1))
        OR cited.value IN (SELECT source_id FROM agent_memory_removed_sources)
        OR cited.value IN (SELECT json_extract(payload_json, '$.supersedesId') FROM transcript_segments
          WHERE json_extract(payload_json, '$.supersedesId') IS NOT NULL)))`;
/** A row under another identity is not the memory that its links belong to. */
const closedMemory = `(CASE WHEN json_valid(m.record_json) THEN json_extract(m.record_json, '$.id') END IS m.id
      AND ${savedMemoryClosed('m.id')})`;

/** Stored memories that cite a removed source or a replaced transcript revision
 * and are not withdrawn yet. With `closed`, an SQL condition, also those that
 * rest on a source which was edited, deleted or closed, and with `unsure` those
 * that need another check. `?1` names sources that
 * this transaction removes and `?2` says whether to include rows that the person
 * deleted. The check for valid JSON leaves an unreadable row to the reader that
 * reports it. */
const citingRemovedSource = (
  closed = '0',
  unsure = '0',
) => `SELECT m.id, m.record_json, m.retired, m.removed, m.closed FROM (SELECT m.id, m.record_json,
    EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = m.id) AS retired,
    ${closed} AS closed, ${unsure} AS unsure, ${citesRemoved} AS removed
  FROM agent_memory_records m
  WHERE NOT EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${withdrawnMemoryMarker} AND source_id = m.id)
    AND (?2 = 1 OR NOT EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = m.id))
  ) m WHERE m.removed OR m.closed OR m.unsure ORDER BY m.id`;

/** The person reviewed, confirmed or stated this memory, and its text can be
 * shown. No other row outlives its source. */
const keptForPerson = (record: PersistedMemoryRecord) =>
  projectDefaultSavedMemory(record) !== null;

/** Stop every use of the memories and keep their rows as they are. They leave the
 * engine and evidence reads, their own IDs are fenced like that of a removed
 * source, and the saved results that cite them stay for display only, as after
 * a deletion. */
async function withdraw(
  tx: SqlExecutor,
  records: readonly PersistedMemoryRecord[],
) {
  await setupMemoryParentQuarantine(tx);
  for (const record of records) await quarantineMemory(tx, record);
  await writeAgentMemoryDeletionMarkers(
    tx,
    new Set(records.map(record => record.id)),
    new Map(),
  );
  for (const record of records) await writeAgentMemoryWithdrawal(tx, record.id);
}

async function settleCiting(tx: SqlExecutor, removing?: ReadonlySet<string>) {
  const followed = await hasSavedMemorySources(tx);
  if (followed) await recordMemoriesOverClosedSources(tx);
  const query = citingRemovedSource(followed ? closedMemory : undefined);
  const { rows } = await tx.execute(query, [
    JSON.stringify([...(removing ?? [])]),
    removing ? 1 : 0,
  ]);
  const deleted: string[] = [];
  const kept: PersistedMemoryRecord[] = [];
  const removedSymptoms = rows.length
    ? await deletedSymptomIds(tx)
    : new Set<string>();
  const parents = rows.length
    ? await memoryParentQuarantineSources(tx)
    : undefined;
  for (const row of rows) {
    const record = decodeAgentMemoryRecord(row.record_json);
    // A row that the person deleted has no text to keep.
    // Without a proof of its parent the memory gets the mark that asks for a new
    // review, as before.
    if (!row.removed && !(await memoryParentAvailable(tx, record, parents)))
      continue;
    // An edited or closed source never deletes a row.
    if (
      !row.removed ||
      (!row.retired && row.id === record.id && keptForPerson(record))
    ) {
      kept.push(record);
      continue;
    }
    // A row whose symptom was deleted already stays hidden and stored. Only the
    // removal of a source it cites takes it.
    if (
      referencesDeletedSymptom(record, removedSymptoms) &&
      !referencesAnySource(record, new Set(removing))
    )
      continue;
    const removed = await tx.execute(
      'DELETE FROM agent_memory_records WHERE id = ?',
      [record.id],
    );
    if (removed.rowsAffected) deleted.push(record.id);
  }
  if (kept.length) await withdraw(tx, kept);
  return { changed: kept.length + deleted.length > 0, deleted };
}

/** Apply removed, edited and closed sources to the stored memories, in the
 * caller's transaction. A memory that the person kept is withdrawn, once; any
 * other goes with a removed source. Without such a memory this writes nothing. */
export async function settleRemovedMemorySources(
  tx: SqlExecutor,
  removing?: ReadonlySet<string>,
) {
  const deleted: string[] = [];
  let changed = false;
  // A memory can cite another one, which is a removed source once withdrawn.
  for (;;) {
    const pass = await settleCiting(tx, removing);
    deleted.push(...pass.deleted);
    if (!pass.changed) return { changed, deleted };
    changed = true;
  }
}

/** The same before a read that has no transaction of its own. */
export async function settleBeforeRead(database: SqlDatabase) {
  const followed = await hasSavedMemorySources(database);
  // One read, because it precedes every read of the memories.
  const query = followed
    ? citingRemovedSource(closedMemory, maybeOverClosedSource('m.id'))
    : citingRemovedSource();
  const { rows } = await database.execute(query, ['[]', 0]);
  if (!rows.length) return false;
  if (
    !rows.some(row => row.removed || row.closed) &&
    !(await memoriesOverClosedSources(database)).length
  )
    return false;
  let changed = false;
  await database.transaction(async tx => {
    ({ changed } = await settleRemovedMemorySources(tx));
  });
  return changed;
}
