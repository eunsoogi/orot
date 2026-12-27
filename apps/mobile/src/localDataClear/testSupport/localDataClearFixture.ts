import {
  createRecordRepository,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  withReopenableDatabase,
  type ReopenableFixture,
} from '../../../test-support/withMigratedDatabase';
import { installNotificationDevice } from './notificationDevice';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import {
  mainTables,
  seededText,
  seedEveryTable,
} from '../../storage/testSupport/seedEveryTable';

const fs = require('node:fs') as {
  existsSync(path: string): boolean;
  readFileSync(path: string): { includes(text: string): boolean };
};

/** The files a phone would hold. `stuck` ones cannot be removed for now. */
export function clearedFiles(stuck: readonly string[] = []) {
  const present = new Set(['recording.m4a', 'meal.jpg', 'document.pdf']);
  const held = new Set(stuck);
  const remove = jest.fn(async (paths: 'all' | readonly string[]) => {
    for (const path of paths === 'all' ? [...present] : paths)
      if (!held.has(path)) present.delete(path);
    return [...present].filter(path => paths === 'all' || paths.includes(path));
  });
  return { present, held, remove };
}

type OpenedApp = ReopenableFixture & {
  readonly repository: RecordRepository;
  readonly notifications: ReturnType<
    typeof installNotificationDevice
  >['device'];
};

/** The database as the app opens it, in a real file. Only the guarded
 * connection gets the complete schema, so a test uses it throughout. Import
 * `mocks/conversationExecution` first: part of that schema loads its module. */
export function withAppDatabase<T>(run: (fixture: OpenedApp) => Promise<T>) {
  return withReopenableDatabase(async raw => {
    const { device, uninstall } = installNotificationDevice();
    try {
      let database = guardedNativeDatabase(raw.database);
      const repository = createRecordRepository(database);
      await completeCanonicalLocalStorageSetup(
        database,
        repository,
        () => true,
      );
      // The last step of the setup, so everything before it is there too.
      expect(await mainTables(database)).toContainEqual(
        expect.objectContaining({ name: 'conversation_artifacts' }),
      );
      serveLocalDatabase(database);
      return await run({
        filename: raw.filename,
        repository,
        notifications: device,
        get database() {
          return database;
        },
        disconnect: raw.disconnect,
        reopen() {
          raw.reopen();
          database = guardedNativeDatabase(raw.database);
        },
      });
    } finally {
      uninstall();
    }
  });
}

/** Every table the app creates holds one synthetic row, and the file has its
 * log, so deleted bytes can be looked for. */
export function withSeededLocalData<T>(
  run: (fixture: OpenedApp) => Promise<T>,
) {
  return withAppDatabase(async fixture => {
    await seedEveryTable(fixture.database);
    await fixture.database.execute('PRAGMA journal_mode = WAL');
    return run(fixture);
  });
}

/** Which of the database's own files still hold seeded text. */
export const filesWithSeededText = (filename: string) =>
  ['', '-wal', '-journal'].filter(
    suffix =>
      fs.existsSync(filename + suffix) &&
      fs.readFileSync(filename + suffix).includes(seededText),
  );

export function serveLocalDatabase(database: SqlDatabase) {
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(openLocalStorage)
    .mockResolvedValue(createRecordRepository(database));
}

/** Rows of every table, to compare before and after. */
export async function everyRow(database: SqlDatabase) {
  const rows: Record<string, unknown[]> = {};
  for (const { name } of await mainTables(database))
    rows[name] = (await database.execute(`SELECT * FROM "${name}"`)).rows;
  return rows;
}

/** Notes every statement, with the end of each transaction as `COMMIT`, and
 * fails the one that `fails` picks before it runs. */
export function failingDatabase(
  database: SqlDatabase,
  fails: (query: string, at: number) => boolean = () => false,
) {
  const statements: string[] = [];
  const step = (query: string) => {
    if (fails(query, statements.push(query) - 1))
      throw new Error('Synthetic storage failure.');
  };
  const observed: SqlDatabase = {
    execute: async (query, parameters) => {
      step(query);
      return database.execute(query, parameters);
    },
    transaction: operation =>
      database.transaction(async transaction => {
        await operation({
          ...transaction,
          execute: async (query, parameters) => {
            step(query);
            return transaction.execute(query, parameters);
          },
        });
        step('COMMIT');
      }),
  };
  return { database: observed, statements };
}

/** A second reader proves what is committed, whatever the first one thinks. */
export async function readCommitted<T>(
  filename: string,
  read: (database: SqlDatabase) => Promise<T>,
) {
  const other = openSqliteTestDatabase(filename);
  try {
    return await read(other.database);
  } finally {
    await other.close();
  }
}
