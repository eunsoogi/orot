import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  exactMemoryMarker,
  exactAgentMemoryDeletionRevision,
} from './agentMemoryDeletionMarkers';
import {
  needsReviewedMemoryVectorRetirement,
  retireReviewedMemoryVectors,
} from './reviewedMemoryVectorRetirement';
import {
  endWaitingRequests,
  eraseRetiredMemoryRecovery,
  eraseStoppedWaitingRequests,
} from './retiredMemoryRecovery';

/** Memory keys that the app derives from a record ID. They hold no words of the
 * memory, and `enqueueExistingHistoryMemories` and the save of reviewed visit
 * questions look rows up by them. Any other key can be written by a model. */
const recordKeys = [
  'manual-history-memory:',
  'conversation-statement:',
  'visit-question-review:',
];

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const strings = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];

/** The same row without anything that the memory said: no text, embedding,
 * tags, entities or free-form metadata. Only listed fields are copied, so an
 * unknown field cannot keep a copy. The source IDs stay because the cleanup of
 * a deleted source and erasing all data find their rows through them. */
function erasedRecord(id: string, serialized: string) {
  const record = object(JSON.parse(serialized));
  const meta = object(record.meta);
  const provenance = object(meta.provenance);
  const sourceIds = strings(provenance.sourceIds);
  const key = meta.memoryKey;
  return JSON.stringify({
    id,
    text: '',
    vector: [],
    tags: [],
    entities: [],
    importance: 0,
    createdAt: typeof record.createdAt === 'number' ? record.createdAt : 0,
    reinforcements: 0,
    meta: {
      ...(typeof key === 'string' &&
        recordKeys.some(prefix => key.startsWith(prefix)) && {
          memoryKey: key,
        }),
      provenance: {
        sourceIds,
        ...(Array.isArray(provenance.sourceReferences) && {
          sourceReferences: provenance.sourceReferences
            .map(object)
            .flatMap(({ id: source, kind }) =>
              typeof source === 'string' && typeof kind === 'string'
                ? [{ kind, id: source }]
                : [],
            ),
        }),
        // Not 'user_stated': its guards abort any write whose text no longer
        // equals the original statement. No reader admits a retired row.
        reviewState: 'human_reviewed',
      },
    },
  });
}

/** Erase in place, in the transaction that holds the person's deletion marker.
 * Deleting the row instead would start the cascades that remove other results.
 * The content-change triggers skip an erased row (memoryContentChangedPredicate).
 * What would continue a request that read the memory goes in the same step. */
export async function eraseRetiredAgentMemory(
  tx: SqlExecutor,
  id: string,
  serialized: string,
  starting = false,
) {
  const erased = await tx.execute(
    `UPDATE agent_memory_records SET record_json = ?
      WHERE id = ? AND EXISTS (
        SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = agent_memory_records.id)`,
    [erasedRecord(id, serialized), id],
  );
  if (erased.rowsAffected !== 1)
    throw new Error('Retired Memory text was not erased exactly once.');
  await eraseRetiredMemoryRecovery(tx, id, starting);
}

const retiredText = `SELECT m.id, m.record_json FROM typed_deletion_markers d
  JOIN agent_memory_records m ON m.id = d.source_id
  WHERE ${exactMemoryMarker}
    AND json_valid(m.record_json) AND json_extract(m.record_json, '$.text') IS NOT ''`;

/** Earlier builds kept the text of a memory that the person deleted when its row
 * could not go. Erase it when the database opens. Only the person's delete
 * action writes this marker, so no other memory is read or changed. An opening
 * without such a row writes nothing. Call after the current content-change
 * triggers are installed: an older definition can remove citing results. */
export async function eraseEarlierRetiredAgentMemories(database: SqlDatabase) {
  await eraseStoppedWaitingRequests(database);
  // Older builds could physically delete the row and leave the vector index.
  // The typed deletion marker survives and determines the same exact chunk.
  const markers = (await exactAgentMemoryDeletionRevision(database)).filter(
    (id): id is string => typeof id === 'string',
  );
  if (!markers.length) return;
  if (
    !(await database.execute(retiredText)).rows.length &&
    !(await needsReviewedMemoryVectorRetirement(database, markers))
  )
    return;
  await database.transaction(async tx => {
    const ids = (await exactAgentMemoryDeletionRevision(tx)).filter(
      (id): id is string => typeof id === 'string',
    );
    await retireReviewedMemoryVectors(tx, ids);
    const { rows } = await tx.execute(retiredText);
    for (const row of rows)
      await eraseRetiredAgentMemory(
        tx,
        String(row.id),
        String(row.record_json),
        true,
      );
    if (rows.length) await endWaitingRequests(tx);
  });
}
