import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { ExclusiveDatabaseSection } from '../storage/exclusiveDatabaseSection';

/** Where native code wants the database snapshot, and its random key. */
export interface ICloudBackupSnapshotTarget {
  directory: string;
  name: string;
  key: string;
}

const SNAPSHOT_KEY = /^[0-9a-f]{64}$/;

async function readUserVersion(
  database: SqlExecutor,
  schema = 'main',
): Promise<number> {
  const result = await database.execute(`PRAGMA ${schema}.user_version`);
  const version = result.rows[0]?.user_version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0)
    throw new Error('The database schema version is unreadable.');
  return version;
}

/** Copies the open encrypted database into a new independently keyed SQLCipher
 * file via the official native online backup API. The existing exclusive
 * source section pins the same connection through version read and native
 * backup completion; no attached database or source change-counter rewrite. */
export async function exportDatabaseSnapshot(
  exclusive: ExclusiveDatabaseSection,
  target: ICloudBackupSnapshotTarget,
): Promise<number> {
  if (!SNAPSHOT_KEY.test(target.key))
    throw new Error('The snapshot key is invalid.');
  if (!target.directory.startsWith('/') || target.name.includes('/'))
    throw new Error('The snapshot location is invalid.');
  return exclusive(async database => {
    const version = await readUserVersion(database);
    if (typeof database.copyEncryptedTo !== 'function')
      throw new Error('Native encrypted database copy is unavailable.');
    await database.copyEncryptedTo(target);
    return version;
  });
}

/**
 * Opens the snapshot with its own key and checks it before upload: the cipher
 * pages authenticate, SQLite finds no corruption, and the schema version is
 * the one exported.
 */
export async function verifyDatabaseSnapshot(
  snapshot: SqlDatabase,
  expectedVersion: number,
): Promise<void> {
  try {
    const cipher = await snapshot.execute('PRAGMA cipher_integrity_check');
    if (cipher.rows.length > 0)
      throw new Error('The snapshot failed the cipher integrity check.');
    const quick = await snapshot.execute('PRAGMA quick_check');
    if (quick.rows.length !== 1 || quick.rows[0]?.quick_check !== 'ok')
      throw new Error('The snapshot failed the integrity check.');
    if ((await readUserVersion(snapshot)) !== expectedVersion)
      throw new Error('The snapshot schema version differs.');
  } finally {
    if (!snapshot.closeAsync)
      throw new Error('Native database closure is unavailable.');
    await snapshot.closeAsync();
  }
}
