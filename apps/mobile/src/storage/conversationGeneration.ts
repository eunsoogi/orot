import type { SqlExecutor } from '@orot/storage';

/** The shared lease generation must be read from the owning executor. */
export async function readConversationGeneration(
  tx: SqlExecutor,
): Promise<number> {
  const result = await tx.execute(
    'SELECT generation FROM conversation_artifact_generation WHERE singleton = 1',
  );
  const value = result.rows[0]?.generation;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error('Conversation generation is unavailable.');
  return value;
}

/** Changes only when all local data is cleared. A result that was made before a
 * clear is not saved after it. A store without conversations has none yet. */
export async function readClearGeneration(
  tx: SqlExecutor,
): Promise<number | null> {
  const table = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_artifact_generation'",
  );
  if (!table.rows.length) return null;
  const { rows } = await tx.execute(
    'SELECT generation FROM conversation_artifact_generation WHERE singleton = 1',
  );
  return typeof rows[0]?.generation === 'number' ? rows[0].generation : null;
}
