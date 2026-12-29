import type { SqlDatabase } from '@orot/storage';
import { removeTransferConsents } from '../storage/removeTransferConsents';
import { verifyDatabaseSnapshot } from './iCloudBackupDatabaseExport';

const SNAPSHOT_ALIAS = 'orot_icloud_restore_snapshot';
const HEX_KEY = /^[0-9a-f]{64}$/i;

const sqlString = (value: string) => `'${value.replace(/'/g, "''")}'`;

export interface ICloudBackupRestoreImportTarget {
  directory: string;
  /** The downloaded snapshot, encrypted with its own random key. */
  snapshotName: string;
  snapshotKey: string;
  /** A new file in the restore folder; native code moves it into place. */
  restoredName: string;
  /** The device database key the app opens the restored file with. */
  databaseKey: string;
  schemaVersion: number;
}

export interface ICloudBackupRestoreDatabaseDriver {
  /** Creates and opens the restored file with the device database key. */
  create(directory: string, name: string, key: string): SqlDatabase;
  /** Opens an existing file read-only, never creating it. */
  openExisting(directory: string, name: string, key: string): SqlDatabase;
}

async function readUserVersion(
  database: SqlDatabase,
  schema: string,
): Promise<number> {
  const result = await database.execute(`PRAGMA ${schema}.user_version`);
  const version = result.rows[0]?.user_version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0)
    throw new Error('The snapshot schema version is unreadable.');
  return version;
}

/**
 * Re-encrypts the downloaded snapshot into a new file under the device
 * database key, inside the restore folder. The device database is not opened
 * and no file outside the restore folder is written. `sqlcipher_export` does
 * not copy `user_version`, so it is set explicitly and then checked, together
 * with the cipher pages and SQLite's own check, by opening the new file again.
 *
 * A withdrawn consent must not come back with the records, so the new file loses the
 * transfer consents of the backup here, before it can be placed. A failure rejects,
 * and the caller discards the folder. Returns whether the backup held any.
 */
export async function importDatabaseSnapshot(
  target: ICloudBackupRestoreImportTarget,
  driver: ICloudBackupRestoreDatabaseDriver,
): Promise<boolean> {
  if (!HEX_KEY.test(target.snapshotKey) || !HEX_KEY.test(target.databaseKey))
    throw new Error('A restore key is invalid.');
  const directory = target.directory.replace(/\/+$/, '');
  const snapshot = `${directory}/${target.snapshotName}`;
  const restored = driver.create(
    directory,
    target.restoredName,
    target.databaseKey,
  );
  let consentsRemoved = false;
  try {
    await restored.execute(
      `ATTACH DATABASE ${sqlString(snapshot)} AS ${SNAPSHOT_ALIAS} KEY ${sqlString(target.snapshotKey)}`,
    );
    try {
      const version = await readUserVersion(restored, SNAPSHOT_ALIAS);
      if (version !== target.schemaVersion)
        throw new Error('The snapshot schema version differs.');
      await restored.execute(
        `SELECT sqlcipher_export('main', '${SNAPSHOT_ALIAS}')`,
      );
      await restored.execute(`PRAGMA main.user_version = ${version}`);
    } finally {
      await restored.execute(`DETACH DATABASE ${SNAPSHOT_ALIAS}`);
    }
    await restored.transaction(async tx => {
      consentsRemoved = await removeTransferConsents(tx);
    });
  } finally {
    await restored.closeAsync?.();
  }
  await verifyDatabaseSnapshot(
    driver.openExisting(directory, target.restoredName, target.databaseKey),
    target.schemaVersion,
  );
  return consentsRemoved;
}
