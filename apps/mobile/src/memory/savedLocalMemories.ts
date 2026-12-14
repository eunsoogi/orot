import { t } from '../i18n';
import type { AgentSavedMemory } from './unifiedSavedMemories';
import type { SqlDatabase } from '@orot/storage';
import { bindSavedAgentMemoryDeletion } from './savedAgentMemoryDeletion';
import { observeSavedMemoryRead } from './savedMemoryReadDiagnostics';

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
      const exact = new Map<string, string>();
      const storage = new SqlCipherAgentMemoryStorage(
        database,
        (id, serialized) => exact.set(id, serialized),
        canRead,
      );
      const memories = await listSavedMemories(storage);
      const hidden = await storage.listUnavailableMetadata();
      if (!canRead()) throw new Error('Saved memory list owner retired.');
      const hiddenIds = new Set(hidden.map(row => row.id));
      const visible = memories.filter(row => !hiddenIds.has(row.id));
      const rows: AgentSavedMemory[] = [
        ...visible,
        ...hidden.map(row => ({
          id: row.id,
          memoryKey: row.id,
          createdAt: row.createdAt,
          text: t('savedMemory.quarantinedParent'),
          kind: 'reviewed_interaction' as const,
          provenance: {
            sourceIds: [],
            sourceDates: [],
            reviewState: 'human_reviewed' as const,
          },
          unavailableReason: row.reason,
        })),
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
