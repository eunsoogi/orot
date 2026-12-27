import { audioSource } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createAgentMemory } from '@orot/agent-memory';
import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { removeLocalSourceWithMemory } from '../../memory/removeSourceWithMemory';
import { createLocalE5RagService } from '../../rag/localE5RagService';
import { writeExactAgentMemoryDeletion } from '../agentMemoryDeletionMarkers';
import { deleteExactAgentMemory } from '../agentMemoryExactDeletion';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../secureDatabase';

export const recordingId = '123e4567-e89b-12d3-a456-426614174001';
export const noteId = 'synthetic-note';

export const openMemory = (database: SqlDatabase) =>
  createAgentMemory({
    storage: new SqlCipherAgentMemoryStorage(database),
    embedder: {
      embed: async entries => entries.map(() => Float32Array.of(1, 0)),
    },
  });

export function recordRemovals(
  database: SqlDatabase,
  repository: RecordRepository,
  memory: Awaited<ReturnType<typeof openMemory>>,
  memoryId: string,
) {
  jest.mocked(openLocalStorage).mockResolvedValue(repository);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest.mocked(createLocalE5RagService).mockReturnValue({
    prepare: async () => {},
    deleteChunks: async () => {},
  } as never);
  return {
    /** Delete the recording, which takes its memory along. */
    removeRecording: () => removeLocalSourceWithMemory(recordingId, memory),
    forget: () => memory.forget(memoryId),
    /** Delete only the memory, as the saved-memory screen does. */
    async removeMemory() {
      const { rows } = await database.execute(
        'SELECT record_json FROM agent_memory_records WHERE id = ?',
        [memoryId],
      );
      return deleteExactAgentMemory(
        database,
        memoryId,
        String(rows[0]?.record_json),
        () => true,
        true,
      );
    },
    /** The deletion of a memory whose origin cannot be proven: the row stays
     * behind a mark. */
    hideMemory: () => writeExactAgentMemoryDeletion(database, memoryId),
  };
}

/** A reviewed memory made from one synthetic recording or typed note, and the
 * app's own ways to delete either. The calling test must mock `secureDatabase`
 * and `localE5RagService`. */
export async function memoryMadeFromRecord(
  database: SqlDatabase,
  repository: RecordRepository,
  kind: 'source_record' | 'manual_history',
) {
  const at = '2026-10-01T02:00:00.000Z';
  const recordId = kind === 'source_record' ? recordingId : noteId;
  if (kind === 'source_record')
    await repository.put(kind, audioSource(recordId));
  else
    await database.execute(
      "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json) VALUES (?, 'note', 0, ?, ?, '{}')",
      [recordId, at, at],
    );
  const memory = await openMemory(database);
  const memoryId = await memory.remember({
    memoryKey: 'synthetic-reviewed-memory',
    text: 'Synthetic reviewed memory',
    kind: 'reviewed_interaction',
    provenance: {
      sourceIds: [recordId],
      sourceReferences: [{ id: recordId, kind }],
      reviewState: 'human_reviewed',
    },
  });
  return {
    recordId,
    memoryId,
    ...recordRemovals(database, repository, memory, memoryId),
  };
}
