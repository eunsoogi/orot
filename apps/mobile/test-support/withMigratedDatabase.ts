import { runMigrations, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';

const fs = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: true; force: true }): void;
};
const { join } = require('node:path') as { join(...parts: string[]): string };
const { tmpdir } = require('node:os') as { tmpdir(): string };

/** A callback owns one migrated connection for its full lifetime. By default
 * it uses the existing in-memory scheduler; an optional file lives only in
 * a fresh helper-owned directory and can never alias another test's database.
 * Keep the callback's SQL/transactions awaited before returning. */
export async function withMigratedDatabase<T>(
  runFixture: (fixture: {
    database: SqlDatabase;
    filename: string;
  }) => Promise<T>,
  options: {
    file?: boolean;
    transaction?: 'immediate' | 'deferred';
  } = {},
): Promise<T> {
  const directory = options.file
    ? fs.mkdtempSync(join(tmpdir(), 'orot-migrated-sqlite-'))
    : undefined;
  const filename = directory ? join(directory, 'fixture.sqlite') : ':memory:';
  try {
    const opened = openSqliteTestDatabase(filename, options.transaction);
    return await withMigratedConnection(opened, ({ database }) =>
      runFixture({ database, filename }),
    );
  } finally {
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
  }
}

/** Keep the caller's SQLite scheduler, instrumentation and extra handles.
 * File queues drain asynchronously, including on migration or callback failure.
 * The connection is owned by this scope and must not escape its callback. */
export async function withMigratedConnection<
  C extends { database: SqlDatabase; close(): unknown },
  T,
>(connection: C, runFixture: (fixture: C) => Promise<T>): Promise<T> {
  try {
    await runMigrations(connection.database);
    return await runFixture(connection);
  } finally {
    await connection.close();
  }
}
