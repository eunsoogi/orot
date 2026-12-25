import type { SqlDatabase } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { contents, launch, saveMemory, type State } from './deletedMemoryText';
import { withSavedReports } from './savedReportsOverOneRecord';

/** Another memory, which the person keeps. */
export const kept = 'kept-memory';

export interface SavedMemoryFiles {
  file: (name: string) => string;
  open: <R>(
    name: string,
    work: (database: SqlDatabase, connection: SqlDatabase) => Promise<R>,
  ) => Promise<R>;
}

/** The database file `seed` holds the memory and one that the person keeps.
 * A test copies it for each of its runs. `open` passes the database as the app
 * uses it, and the connection below it, on which a look of the test stays
 * unnoticed by the app. */
export async function withSavedMemory<T>(
  state: State,
  work: (files: SavedMemoryFiles) => Promise<T>,
) {
  const directory = mkdtempSync(join(tmpdir(), 'saved-memory-'));
  const file = (name: string) => join(directory, `${name}.sqlite`);
  try {
    // The saved reports hold the AI result that a memory can be built on.
    await withSavedReports(
      async () => undefined,
      async ({ database }) => {
        await launch(database);
        await saveMemory(database, state);
        await saveMemory(database, 'built on a deleted record', kept, 'Other');
        await database.execute(`VACUUM INTO '${file('seed')}'`);
      },
    );
    return await work({
      file,
      open: async (name, run) => {
        const connection = openSqliteTestDatabase(file(name));
        try {
          // Only the order of the writes matters here, not a power loss.
          await connection.database.execute('PRAGMA synchronous = OFF');
          return await run(
            guardedNativeDatabase(connection.database),
            connection.database,
          );
        } finally {
          connection.close();
        }
      },
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** The committed rows of a connection, and `copy` of its file at that moment.
 * Opening a copy only to look at it takes longer than the look, because SQLite
 * reads the whole schema again. No other statement runs in between, so the rows
 * are those of the copied file. */
export async function committedRows(connection: SqlDatabase, copy = () => {}) {
  let rows: Record<string, unknown[]> = {};
  await connection.transaction(async tx => {
    copy();
    rows = await contents(tx);
  });
  return rows;
}
