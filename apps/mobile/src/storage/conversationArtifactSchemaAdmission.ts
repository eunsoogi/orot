import type { SqlDatabase } from '@orot/storage';
import { setupConversationArtifactSchema } from './conversationArtifactSchema';

const attempts = new WeakMap<SqlDatabase, Promise<void>>();

/** Schema setup is a writer; sharing its settled proof across wrappers on the
 * identical connection avoids retiring unrelated authorized readers. Nothing
 * is reused on another connection or after a failed setup. */
export function ensureConversationArtifactSchema(database: SqlDatabase) {
  const existing = attempts.get(database);
  if (existing) return existing;
  const pending = Promise.resolve()
    // Period validation can sort private health values; keep them in memory.
    .then(() => database.execute('PRAGMA temp_store = MEMORY'))
    .then(() => database.transaction(setupConversationArtifactSchema))
    .catch(error => {
      if (attempts.get(database) === pending) attempts.delete(database);
      throw error;
    });
  attempts.set(database, pending);
  return pending;
}
