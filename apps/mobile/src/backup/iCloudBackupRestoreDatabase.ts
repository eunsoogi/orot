import type { SqlDatabase } from '@orot/storage';
import type { CopyEncryptedTo } from '../storage/officialDatabaseFacade';
import { removeTransferConsents } from '../storage/removeTransferConsents';
import { verifyDatabaseSnapshot } from './iCloudBackupDatabaseExport';

const HEX_KEY = /^[0-9a-f]{64}$/i;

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
  /** Opens the already copied restored file with its device key, never creating it. */
  openRestored(directory: string, name: string, key: string): SqlDatabase;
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

/** Re-encrypts the independently keyed downloaded snapshot into a new file
 * under the device key through the official online backup API. Both native
 * handles settle before the candidate can be placed. Transfer consents are
 * removed in their existing committed transaction before final readback. */
export async function importDatabaseSnapshot(
  target: ICloudBackupRestoreImportTarget,
  driver: ICloudBackupRestoreDatabaseDriver,
): Promise<boolean> {
  if (!HEX_KEY.test(target.snapshotKey) || !HEX_KEY.test(target.databaseKey))
    throw new Error('A restore key is invalid.');
  const directory = target.directory.replace(/\/+$/, '');
  const snapshot = driver.openExisting(
    directory,
    target.snapshotName,
    target.snapshotKey,
  );
  try {
    const version = await readUserVersion(snapshot, 'main');
    if (version !== target.schemaVersion)
      throw new Error('The snapshot schema version differs.');
    const copy = Reflect.get(snapshot, 'copyEncryptedTo') as
      CopyEncryptedTo | undefined;
    if (typeof copy !== 'function')
      throw new Error('Native encrypted database copy is unavailable.');
    await copy.call(snapshot, {
      directory,
      name: target.restoredName,
      key: target.databaseKey,
    });
  } finally {
    if (!snapshot.closeAsync)
      throw new Error('Native database closure is unavailable.');
    await snapshot.closeAsync();
  }
  const restored = driver.openRestored(
    directory,
    target.restoredName,
    target.databaseKey,
  );
  let consentsRemoved = false;
  try {
    await restored.transaction(async tx => {
      consentsRemoved = await removeTransferConsents(tx);
    });
  } finally {
    if (!restored.closeAsync)
      throw new Error('Native database closure is unavailable.');
    await restored.closeAsync();
  }
  await verifyDatabaseSnapshot(
    driver.openExisting(directory, target.restoredName, target.databaseKey),
    target.schemaVersion,
  );
  return consentsRemoved;
}
