import { t } from '../i18n';
import type { AgentSavedMemory } from './unifiedSavedMemories';
import type { SqlDatabase } from '@orot/storage';
import { bindSavedAgentMemoryDeletion } from './savedAgentMemoryDeletion';
import { observeSavedMemoryRead } from './savedMemoryReadDiagnostics';
import { readCommittedScreen } from '../storage/committedScreenRead';
import {
  ensureAgentMemorySchema,
  readyAgentMemorySchemaFor,
} from '../storage/agentMemorySchema';

/** Browse protected storage only on demand, without preparing a model or provider. */
export async function loadSavedLocalMemories() {
  const { isCurrentLocalAgentMemoryDatabase, openLocalAgentMemoryDatabase } =
    await observeSavedMemoryRead(
      'saved_memory_modules',
      () => import('../storage/secureDatabase'),
    );
  const database = await observeSavedMemoryRead(
    'saved_memory_open',
    openLocalAgentMemoryDatabase,
  );
  return readSavedLocalMemoryDatabase(database, () =>
    isCurrentLocalAgentMemoryDatabase(database),
  );
}

/** Resolve the stock database read and its optional exact-row action together. */
export async function readSavedLocalMemoryDatabase(
  database: SqlDatabase,
  current: () => boolean,
  selected?: () => boolean,
) {
  const canRead = () => current() && selected?.() !== false;
  const { listSavedMemories } =
    require('@orot/agent-memory') as typeof import('@orot/agent-memory');
  const { SqlCipherAgentMemoryStorage } =
    require('../storage/agentMemoryStorage') as typeof import('../storage/agentMemoryStorage');
  return observeSavedMemoryRead(
    'saved_memory_read',
    async (): Promise<AgentSavedMemory[]> => {
      if (!canRead()) throw new Error('Saved memory list owner retired.');
      // Schema setup writes, so it stays on the writer, once per connection.
      await ensureAgentMemorySchema(database);
      // One committed snapshot on the screen reader; deletion stays on the writer.
      const { exact, memories, hidden } = await readCommittedScreen(
        database,
        async reader => {
          await readyAgentMemorySchemaFor(database, reader);
          const admitted = new Map<string, string>();
          const storage = new SqlCipherAgentMemoryStorage(
            reader,
            (id, serialized) => admitted.set(id, serialized),
            canRead,
          );
          return {
            exact: admitted,
            memories: await listSavedMemories(storage),
            hidden: await storage.listUnavailableMetadata(),
          };
        },
      );
      if (!canRead()) throw new Error('Saved memory list owner retired.');
      const hiddenIds = new Set(hidden.map(row => row.id));
      const visible = memories.filter(row => !hiddenIds.has(row.id));
      const rows: AgentSavedMemory[] = [
        ...visible,
        ...hidden.map(({ id, createdAt, reason, saved }) =>
          saved
            ? {
                ...saved,
                unavailableReason: reason,
                historicalSnapshot: true as const,
              }
            : {
                id,
                memoryKey: id,
                createdAt,
                text: t('savedMemory.quarantinedParent'),
                kind: 'reviewed_interaction' as const,
                provenance: {
                  sourceIds: [],
                  sourceDates: [],
                  reviewState: 'human_reviewed' as const,
                },
                unavailableReason: reason,
              },
        ),
      ];
      // The closure gets the exact admitted bytes, not a display ID or caption.
      for (const row of rows) {
        const serialized = exact.get(row.id);
        if (serialized && current())
          bindSavedAgentMemoryDeletion(row, database, serialized, current);
      }
      return rows;
    },
  );
}
