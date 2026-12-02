import { runMigrations } from './migrations';
import { ensureSourceLinkedCheckpointCleanupIndexes } from './sourceLinkedCheckpoints';
import type { SqlDatabase } from './sql';

/** Run startup SQL on the supplied facade only. The owning caller retains
 * physical settlement and closure, credential readiness, and publication.
 * An optional lifetime check gates phases, not individual native SQL writes. */
export async function prepareOpenedEncryptedDatabase(
  database: SqlDatabase,
  current?: () => boolean,
  observeUpgrade?: (running: boolean) => void,
): Promise<void> {
  const assertCurrent = () => {
    if (current && !current()) {
      throw new Error('The encrypted database setup owner retired.');
    }
  };
  assertCurrent();
  await database.execute('SELECT count(*) AS schema_count FROM sqlite_master');
  assertCurrent();
  await runMigrations(database, observeUpgrade);
  assertCurrent();
  await ensureSourceLinkedCheckpointCleanupIndexes(database);
  assertCurrent();
}
