import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { ExclusiveDatabaseSection } from '../storage/exclusiveDatabaseSection';

/** Where native code wants the database snapshot, and its random key. */
export interface ICloudBackupSnapshotTarget {
  directory: string;
  name: string;
  key: string;
}

const SNAPSHOT_ALIAS = 'orot_icloud_backup_snapshot';
const SNAPSHOT_KEY = /^[0-9a-f]{64}$/;

const sqlString = (value: string) => `'${value.replace(/'/g, "''")}'`;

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

/**
 * Copies the open encrypted database into a new SQLCipher file encrypted with
 * the snapshot key. `sqlcipher_export` reads the source in one statement, so
 * the copy is one consistent point in time; the device database key is never
 * used for the copy. `user_version` is not copied by the export, so it is set
 * explicitly. Returns the schema version of the copy.
 *
 * Everything from reading the version to `DETACH` runs in one exclusive
 * section of the connection. A write or transaction from the rest of the app
 * waits until the copy is detached, so it can neither run inside the export
 * nor hold a transaction open that keeps the copy attached.
 */
export async function exportDatabaseSnapshot(
  exclusive: ExclusiveDatabaseSection,
  target: ICloudBackupSnapshotTarget,
): Promise<number> {
  if (!SNAPSHOT_KEY.test(target.key))
    throw new Error('The snapshot key is invalid.');
  if (!target.directory.startsWith('/') || target.name.includes('/'))
    throw new Error('The snapshot location is invalid.');
  const path = `${target.directory.replace(/\/+$/, '')}/${target.name}`;
  return exclusive(async database => {
    const version = await readUserVersion(database);
    // A copy left attached by an interrupted run would make ATTACH fail and
    // keep the old snapshot file open, so it is detached first.
    if (await isAttached(database))
      await database.execute(`DETACH DATABASE ${SNAPSHOT_ALIAS}`);
    await database.execute(
      `ATTACH DATABASE ${sqlString(path)} AS ${SNAPSHOT_ALIAS} KEY ${sqlString(target.key)}`,
    );
    try {
      await database.execute(`SELECT sqlcipher_export('${SNAPSHOT_ALIAS}')`);
      await database.execute(
        `PRAGMA ${SNAPSHOT_ALIAS}.user_version = ${version}`,
      );
    } finally {
      await database.execute(`DETACH DATABASE ${SNAPSHOT_ALIAS}`);
    }
    return version;
  });
}

async function isAttached(database: SqlExecutor): Promise<boolean> {
  const attached = await database.execute('PRAGMA database_list');
  return attached.rows.some(row => row.name === SNAPSHOT_ALIAS);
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
    await snapshot.closeAsync?.();
  }
}
