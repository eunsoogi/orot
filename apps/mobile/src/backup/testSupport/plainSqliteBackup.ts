/** Host stand-in for the cipher parts of the backup copy. The host SQLite has
 * no `KEY` clause and no `sqlcipher_export`, so the clause is dropped and the
 * export becomes SQLite's own whole-file copy. Every other statement is the
 * production export and restore code. Encryption is not covered here. */
import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { exportDatabaseSnapshot } from '../iCloudBackupDatabaseExport';
import { restoreICloudBackup } from '../iCloudBackupRestore';

const fs = require('node:fs') as {
  renameSync(from: string, to: string): void;
  rmSync(path: string, options: { force: true }): void;
};

function withoutCipher(filename: string): SqlDatabase {
  const connection = openSqliteTestDatabase(filename);
  const attached = new Map<string, string>();
  return {
    ...connection.database,
    async execute(sql, bindings) {
      const attach = /^ATTACH DATABASE '([^']+)' AS (\w+) KEY '\w+'$/u.exec(
        sql,
      );
      if (attach) {
        attached.set(attach[2]!, attach[1]!);
        return connection.database.execute(
          `ATTACH DATABASE '${attach[1]}' AS ${attach[2]}`,
        );
      }
      const copy = /^SELECT sqlcipher_export\('(\w+)'(?:, '(\w+)')?\)$/u.exec(
        sql,
      );
      if (copy)
        return connection.database.execute(
          `VACUUM ${copy[2] ?? 'main'} INTO '${copy[1] === 'main' ? filename : attached.get(copy[1]!)}'`,
        );
      return connection.database.execute(sql, bindings);
    },
    closeAsync: async () => connection.close(),
  };
}

const snapshotName = 'snapshot.sqlite';
const restoredName = 'restored.sqlite';

/** Take the database file through the backup export and the app's restore. Only the
 * download and the last file move are doubles. `wrap` sees the file being restored.
 * Returns the placed file, in the same directory, and what the restore reports. */
export async function restoreFromBackup(
  filename: string,
  wrap: (restored: SqlDatabase) => SqlDatabase = database => database,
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
          create: (folder, name) => wrap(withoutCipher(`${folder}/${name}`)),
          openExisting: (folder, name) => withoutCipher(`${folder}/${name}`),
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
