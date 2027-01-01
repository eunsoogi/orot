import type { LocalEmbeddingWrite } from '@orot/rag';
import type { SqlExecutor } from '@orot/storage';
import { missingPersistedEvidenceSpans } from './persistedEvidenceSpanIndex';
import { assertUnclearedRecordReferences } from '../localDataClear/clearedRecordFence';
import {
  deletedSymptomIds,
  readSelectedSymptomQuarantine,
} from './agentMemorySymptomQuarantine';
import {
  hasIndependentReviewedMemoryAlias,
  reviewedMemoryChunkId,
  selectedRetiredReviewedMemoryIds,
} from './reviewedMemoryIdentity';
import {
  REMOVED_CHUNKS_TABLE,
  REMOVED_SOURCES_TABLE,
} from './ragEmbeddingSchemaShape';

export async function assertRagEvidenceNotRemoved(
  executor: SqlExecutor,
  entries: readonly LocalEmbeddingWrite[],
): Promise<void> {
  if (
    (
      await missingPersistedEvidenceSpans(
        executor,
        entries.flatMap(entry => entry.sourceReferences ?? []),
      )
    ).size
  )
    throw new Error('Removed evidence cannot be indexed again.');
  const selectedAliases = () => entries.flatMap(entry => entry.sourceRecordIds);
  const selected = await readSelectedSymptomQuarantine(
    executor,
    selectedAliases(),
  );
  const deletedSymptoms =
    selected.matches(selectedAliases()) ?? (await deletedSymptomIds(executor));
  for (const entry of entries) {
    for (const id of entry.sourceRecordIds) {
      if (!deletedSymptoms.has(id)) continue;
      const refs =
        entry.sourceReferences?.filter(reference => reference.id === id) ?? [];
      // Untyped legacy writes are ambiguous; typed records of other kinds remain independent.
      if (
        !refs.length ||
        refs.some(reference => reference.kind === 'symptom_entry')
      ) {
        throw new Error('Removed symptom evidence cannot be indexed again.');
      }
    }
  }
  const sourceRecordIds = [
    ...new Set(entries.flatMap(entry => entry.sourceRecordIds)),
  ];
  await assertUnclearedRecordReferences(executor, sourceRecordIds);
  const retiredMemory = await selectedRetiredReviewedMemoryIds(
    executor,
    sourceRecordIds,
  );
  for (const entry of entries) {
    for (const id of entry.sourceRecordIds) {
      if (!retiredMemory.has(id)) continue;
      const references =
        entry.sourceReferences?.filter(ref => ref.id === id) ?? [];
      // The typed canonical chunk is forbidden even if an older cache has not
      // settled. An untyped legacy write cannot prove an independent owner.
      if (
        entry.chunkId === reviewedMemoryChunkId(id) ||
        references.some(ref => ref.kind === 'reviewed_memory') ||
        (!references.length &&
          !(await hasIndependentReviewedMemoryAlias(executor, entry, id)))
      )
        throw new Error('Removed evidence cannot be indexed again.');
    }
  }
  const removedSource = await executor.execute(
    `SELECT source_record_id FROM ${REMOVED_SOURCES_TABLE} WHERE source_record_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
    [JSON.stringify(sourceRecordIds)],
  );
  const removedChunk = await executor.execute(
    `SELECT chunk_id FROM ${REMOVED_CHUNKS_TABLE} WHERE chunk_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
    [JSON.stringify(entries.map(entry => entry.chunkId))],
  );
  if (removedSource.rows.length > 0 || removedChunk.rows.length > 0) {
    throw new Error('Removed evidence cannot be indexed again.');
  }
}
