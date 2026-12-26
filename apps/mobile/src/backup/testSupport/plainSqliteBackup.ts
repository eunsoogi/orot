/** Host stand-in for the cipher parts of the backup copy. The host SQLite has
 * no `KEY` clause and no `sqlcipher_export`, so the clause is dropped and the
 * export becomes SQLite's own whole-file copy. Every other statement is the
 * production export and restore code. Encryption is not covered here. */
import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { exportDatabaseSnapshot } from '../iCloudBackupDatabaseExport';
import { importDatabaseSnapshot } from '../iCloudBackupRestoreDatabase';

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

/** Take the database file through the backup export and the restore import.
 * Returns the restored file, in the same directory. */
export async function backUpAndRestore(filename: string) {
  const directory = filename.slice(0, filename.lastIndexOf('/'));
  const source = withoutCipher(filename);
  const snapshotKey = 'a'.repeat(64);
  try {
    const schemaVersion = await exportDatabaseSnapshot(work => work(source), {
      directory,
      name: 'snapshot.sqlite',
      key: snapshotKey,
    });
    await importDatabaseSnapshot(
      {
        directory,
        snapshotName: 'snapshot.sqlite',
        snapshotKey,
        restoredName: 'restored.sqlite',
        databaseKey: 'b'.repeat(64),
        schemaVersion,
      },
      {
        create: (folder, name) => withoutCipher(`${folder}/${name}`),
        openExisting: (folder, name) => withoutCipher(`${folder}/${name}`),
      },
    );
  } finally {
    await source.closeAsync?.();
  }
  return `${directory}/restored.sqlite`;
}
