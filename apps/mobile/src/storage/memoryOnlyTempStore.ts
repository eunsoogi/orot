import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from './protectedReadLease';

const initializedOwners = new WeakSet<object>();
const witness = 'orot_memory_only_temp_store_witness';

/** Establish a connection-local witness before the canonical owner publishes.
 * The empty marker cannot carry user data. SQLite drops it if the connection's
 * temp_store mode changes, and a replacement connection has no marker. */
export async function initializeMemoryOnlyTempStore(connection: SqlDatabase) {
  await connection.execute('PRAGMA temp_store = MEMORY');
  await connection.execute(
    `CREATE TEMP TABLE IF NOT EXISTS ${witness} (marker INTEGER)`,
  );
  const owner = protectedDatabaseOwnerIdentity(connection);
  if (owner) initializedOwners.add(owner);
}

/** A routing hint only. The current transaction still proves the TEMP marker. */
export function mayHaveMemoryOnlyTempStore(database: SqlDatabase) {
  const owner = protectedDatabaseOwnerIdentity(database);
  return !!owner && initializedOwners.has(owner);
}

/** Native owned transactions prohibit connection-policy PRAGMAs, including
 * those invoked by virtual pragma tables. Read the current TEMP catalog on
 * the transaction connection instead, before any private sort. */
export async function hasMemoryOnlyTempStore(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_temp_master WHERE type = 'table' AND name = ?",
    [witness],
  );
  return rows.length === 1;
}
