import type { SqlTransaction } from '@orot/storage';
import { deleteAgentMemoryIn } from './agentMemoryExactDeletion';

/** Removes the selected saved memory using the same erasure as the Memory screen. */
export async function removeStoredConversationMemory(
  tx: SqlTransaction,
  id: string,
) {
  const { rows } = await tx.execute(
    'SELECT record_json FROM agent_memory_records WHERE id = ?',
    [id],
  );
  const record = rows[0]?.record_json;
  if (
    typeof record !== 'string' ||
    !(await deleteAgentMemoryIn(tx, id, record))
  )
    throw new Error('The item is no longer stored.');
}
