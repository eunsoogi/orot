import type { AgentSavedMemory, SavedMemory } from './unifiedSavedMemories';
import type { SqlDatabase } from '@orot/storage';

type DeleteExpected = (
  current: () => boolean,
  requirePhysical?: boolean,
) => Promise<boolean>;
const deletions = new WeakMap<SavedMemory, DeleteExpected>();

/** Only the admitted storage reader can attach a delete capability to this row
 * reference; no list identifier, historical snapshot, or bookmark can mint it. */
export function bindSavedAgentMemoryDeletion(
  row: AgentSavedMemory,
  database: SqlDatabase,
  serialized: string,
  storageCurrent: () => boolean,
) {
  deletions.set(row, (current, requirePhysical) => {
    const { deleteExactAgentMemory } =
      require('../storage/agentMemoryExactDeletion') as typeof import('../storage/agentMemoryExactDeletion');
    return deleteExactAgentMemory(
      database,
      row.id,
      serialized,
      () => current() && storageCurrent(),
      requirePhysical,
    );
  });
}

export function savedAgentMemoryDeletion(row: SavedMemory) {
  return deletions.get(row);
}
