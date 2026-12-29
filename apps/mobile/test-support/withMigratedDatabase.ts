import { runMigrations, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';

const fs = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: true; force: true }): void;
};
const { join } = require('node:path') as { join(...parts: string[]): string };
const { tmpdir } = require('node:os') as { tmpdir(): string };

type Connection = { database: SqlDatabase; close(): unknown };
type Fixture = { database: SqlDatabase; filename: string };
export type ReopenableFixture = Fixture & {
  disconnect(): void;
  reopen(): void;
};
type Options = { file?: boolean; transaction?: 'immediate' | 'deferred' };

/** Only the owner of a temporary directory removes it. Even an open failure
 * must leave no SQLite file, journal, or WAL behind. */
export async function withDatabasePath<T>(
  file: boolean,
  run: (filename: string) => Promise<T>,
) {
  if (!file) return run(':memory:');
  const directory = fs.mkdtempSync(join(tmpdir(), 'orot-migrated-sqlite-'));
  try {
    return await run(join(directory, 'fixture.sqlite'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

/** A callback owns one migrated connection for its full lifetime. Keep all
 * SQL and transactions awaited before returning, including on a file queue. */
export function withMigratedDatabase<T>(
  runFixture: (fixture: Fixture) => Promise<T>,
  options: Options = {},
): Promise<T> {
  return withDatabasePath(options.file ?? false, filename =>
    withMigratedConnection(
      openSqliteTestDatabase(filename, options.transaction),
      ({ database }) => runFixture({ database, filename }),
    ),
  );
}

/** Reopen the same file without migrating again. Consumers can retain the
 * old handle to prove that a restarted reader observes committed data. */
export function withReopenableDatabase<T>(
  runFixture: (fixture: ReopenableFixture) => Promise<T>,
) {
  return withDatabasePath(true, async filename => {
    let current: ReturnType<typeof openSqliteTestDatabase> | undefined;
    const disconnect = () => {
      const previous = current;
      current = undefined;
      previous?.close();
    };
    let finished = false;
    function reopen() {
      if (finished) throw new Error('The fixture has been closed.');
      disconnect();
      current = openSqliteTestDatabase(filename);
    }
    reopen();
    return withMigratedConnection(
      {
        filename,
        get database() {
          if (!current) throw new Error('The fixture has been closed.');
          return current.database;
        },
        disconnect,
        reopen,
        close() {
          finished = true;
          disconnect();
        },
      },
      runFixture,
    );
  });
}

/** For a borrowed writer (an instrumented transaction, a second connection,
 * or an existing test host), leave teardown to the owning fixture. */
export async function prepareBorrowedDatabase(database: SqlDatabase) {
  await runMigrations(database);
  return database;
}

/** Some setups return a live fixture to a test that controls its lifetime.
 * Transfer ownership only after a successful migration. */
export async function openMigratedConnection<C extends Connection>(
  connection: C,
  database = connection.database,
): Promise<C> {
  try {
    await prepareBorrowedDatabase(database);
    return connection;
  } catch (error) {
    await connection.close();
    throw error;
  }
}

/** Return a live memory connection when a mounted owner outlives setup.
 * Its owner remains responsible for closing it after the final read. */
export function openMigratedMemoryDatabase() {
  return openMigratedConnection(openSqliteTestDatabase(':memory:'));
}

/** Keep the caller's SQLite scheduler, instrumentation and extra handles.
 * File queues drain asynchronously, including on migration or callback failure.
 * The connection is owned by this scope and must not escape its callback. */
export async function withMigratedConnection<C extends Connection, T>(
  connection: C,
  runFixture: (fixture: C) => Promise<T>,
): Promise<T> {
  try {
    await prepareBorrowedDatabase(connection.database);
    return await runFixture(connection);
  } finally {
    await connection.close();
  }
}
