import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { setupConversationArtifactSchema } from './conversationArtifactSchema';
import { canonicalRetentionPreparation } from './canonicalRetentionSchema';

type Readiness = { version?: number; pending?: Promise<void> };
const readiness = new WeakMap<SqlDatabase, Readiness>();

async function schemaVersion(executor: SqlExecutor) {
  const { rows } = await executor.execute('PRAGMA schema_version');
  const version = rows[0]?.schema_version;
  if (typeof version !== 'number' || !Number.isSafeInteger(version))
    throw new Error('Conversation archive schema version is unavailable.');
  return version;
}

/** Reuse initialization only on the identical connection and SQLite schema.
 * An import that changes triggers/indexes must reinitialize even on the same
 * connection; ordinary row changes do not change SQLite's schema version. */
export function ensureConversationArtifactSchema(database: SqlDatabase) {
  const canonical = canonicalRetentionPreparation(database);
  if (canonical) return canonical;
  const state = readiness.get(database) ?? {};
  if (state.pending) return state.pending;
  const pending = Promise.resolve()
    .then(async () => {
      if (
        state.version !== undefined &&
        (await schemaVersion(database)) === state.version
      )
        return;
      // Period checks sort protected health values in SQLite temporary storage.
      await database.execute('PRAGMA temp_store = MEMORY');
      let version: number | undefined;
      await database.transaction(async tx => {
        await setupConversationArtifactSchema(tx);
        version = await schemaVersion(tx);
      });
      // Publish only the schema observed inside the acknowledged transaction.
      if (version === undefined || (await schemaVersion(database)) !== version)
        throw new Error('Conversation archive schema changed during setup.');
      state.version = version;
    })
    .catch(error => {
      readiness.delete(database);
      throw error;
    })
    .finally(() => {
      delete state.pending;
    });
  state.pending = pending;
  readiness.set(database, state);
  return pending;
}
