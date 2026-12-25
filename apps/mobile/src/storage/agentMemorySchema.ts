import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { agentMemoryDatabaseFacade } from './agentMemoryDatabaseFacade';
import { completeSavedMemorySources } from './savedMemorySourceSetup';
import { ensureTypedDeletionMarkers } from './typedDeletionMarkers';

const schemaReady = new WeakMap<SqlDatabase, Promise<void>>();

/** Each saved-memory list read builds a new adapter. Schema setup (tables and
 * marker triggers, including DROP/CREATE TRIGGER writes) runs once per open
 * connection instead of once per read: repeating it made every saved-memory
 * read queue several extra statements behind active writers. A failed setup
 * is retried by the next read, not remembered. */
export function ensureAgentMemorySchema(database: SqlDatabase) {
  let ready = schemaReady.get(database);
  if (ready) return ready;
  // No later setup follows on a database opened without the app's startup.
  ready = installAgentMemorySchema(database).then(() =>
    database.transaction(completeSavedMemorySources),
  );
  const pending = ready;
  schemaReady.set(database, pending);
  pending.catch(() => {
    if (schemaReady.get(database) === pending) schemaReady.delete(database);
  });
  return pending;
}

/** Install the existing memory and deletion schema under the caller's owner.
 * What follows the sources of the memories is not part of it: startup installs
 * that with the last of its schema, so that a failed start leaves none of it. */
export async function installAgentMemorySchema(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS agent_memory_records (id TEXT PRIMARY KEY NOT NULL, record_json TEXT NOT NULL)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS agent_memory_removed_sources (source_id TEXT PRIMARY KEY NOT NULL)',
  );
  await ensureTypedDeletionMarkers(tx);
}

/** Called after committed canonical setup so the first model read can use the
 * exact shared facade without recreating schema under an evidence receipt. */
export function markCanonicalAgentMemorySchemaCommitted(owner: SqlDatabase) {
  const ready = Promise.resolve();
  schemaReady.set(owner, ready);
  schemaReady.set(agentMemoryDatabaseFacade(owner), ready);
}

/** A screen read (#4065) runs on a read-only connection that cannot create
 * tables. Once the writer's schema is ready, the same file has it, so the
 * read adapter reuses the writer's readiness instead of writing. */
export async function readyAgentMemorySchemaFor(
  writer: SqlDatabase,
  reader: SqlDatabase,
) {
  const ready = ensureAgentMemorySchema(writer);
  await ready;
  schemaReady.set(reader, ready);
}
