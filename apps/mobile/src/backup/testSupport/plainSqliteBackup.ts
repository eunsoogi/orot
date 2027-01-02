/** Plain system-SQLite fixture for app copy sequencing. The native stock
 * SQLCipher encrypted old/new-key contract is exercised independently. */
import type { SqlDatabase } from '@orot/storage';
import type { CopyEncryptedTo } from '../../storage/officialDatabaseFacade';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { exportDatabaseSnapshot } from '../iCloudBackupDatabaseExport';
import { restoreICloudBackup } from '../iCloudBackupRestore';

const fs = require('node:fs') as {
  renameSync(from: string, to: string): void;
  rmSync(path: string, options: { force: true }): void;
};

export type PlainBackupDatabase = SqlDatabase & {
  copyEncryptedTo: CopyEncryptedTo;
};

function withoutCipher(filename: string): PlainBackupDatabase {
  const connection = openSqliteTestDatabase(filename);
  return {
    ...connection.database,
    async copyEncryptedTo(target) {
      const path = `${target.directory}/${target.name}`.replace(/'/g, "''");
      await connection.database.execute(`VACUUM INTO '${path}'`);
    },
    closeAsync: async () => connection.close(),
  };
}

const snapshotName = 'snapshot.sqlite';
const restoredName = 'restored.sqlite';

/** Take the database file through the backup export and the app's restore. Only the
 * download and the last file move are doubles. `wrap` sees each restore handle,
 * including the snapshot copy and the final verification.
 * Returns the placed file, in the same directory, and what the restore reports. */
export async function restoreFromBackup(
  filename: string,
  wrap: (database: PlainBackupDatabase) => PlainBackupDatabase = database =>
    database,
) {
  const directory = filename.slice(0, filename.lastIndexOf('/'));
  const source = withoutCipher(filename);
  const key = 'a'.repeat(64);
  const token = 'synthetic';
  const placed = `${directory}/placed.sqlite`;
  try {
    const schemaVersion = await exportDatabaseSnapshot(work => work(source), {
      directory,
      name: snapshotName,
      key,
    });
    const prepared = { token, directory, snapshotName, restoredName, key };
    const discard = async () => {
      fs.rmSync(`${directory}/${restoredName}`, { force: true });
      fs.rmSync(`${directory}/${snapshotName}`, { force: true });
    };
    const report = await restoreICloudBackup(
      token,
      { allowsCellularAccess: false },
      {
        native: {
          restoreOffers: async () => [],
          hasRestoreKey: async () => true,
          prepareRestore: async () => ({ ...prepared, schemaVersion }),
          installRestore: async () => {
            fs.renameSync(`${directory}/${restoredName}`, placed);
            await discard();
          },
          discardRestore: discard,
        },
        databaseFileState: async () => 'missing',
        databaseKey: async () => 'b'.repeat(64),
        driver: {
          openRestored: (folder, name) =>
            wrap(withoutCipher(`${folder}/${name}`)),
          openExisting: (folder, name) =>
            wrap(withoutCipher(`${folder}/${name}`)),
        },
        currentSchemaVersion: schemaVersion,
      },
    );
    return { placed, report };
  } finally {
    await source.closeAsync?.();
  }
}

export const backUpAndRestore = async (filename: string) =>
  (await restoreFromBackup(filename)).placed;
