import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import fixture from './historicalPatternStoredRows.json';

/** Rows exported directly from the signed prior writer's synthetic SQLite.
 * Restore bytes verbatim rather than asking the current writer to regenerate an old answer. */
export async function restoreHistoricalPatternRows(path: string) {
  const seed = openSqliteTestDatabase(path, 'deferred');
  try {
    await prepareBorrowedDatabase(seed.database);
    await seed.database.transaction(async tx => {
      for (const { table, columns, rows, createSql } of fixture.tables) {
        await tx.execute(
          createSql.replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS '),
        );
        const parameters = columns.map(() => '?').join(', ');
        for (const row of rows)
          await tx.execute(
            'INSERT INTO ' +
              table +
              ' (' +
              columns.join(', ') +
              ') VALUES (' +
              parameters +
              ')',
            row,
          );
      }
      for (const index of fixture.indexes)
        await tx.execute(
          index.replace(/^CREATE INDEX /, 'CREATE INDEX IF NOT EXISTS '),
        );
    });
    return (
      await seed.database.execute(
        'SELECT id,created_at,result_json FROM conversation_artifacts ORDER BY id',
      )
    ).rows;
  } finally {
    seed.close();
  }
}

/** An ordinary DEFERRED repository write holds a RESERVED lock, not EXCLUSIVE. */
export async function withCheckpointWriterHeld<T>(
  peer: SqlDatabase,
  read: () => Promise<T>,
) {
  let release!: () => void;
  let ready!: () => void;
  const held = new Promise<void>(done => {
    release = done;
  });
  const started = new Promise<void>(done => {
    ready = done;
  });
  const writer = createRecordRepository(peer).transaction(async tx => {
    await tx.putSyncCheckpoint({
      key: 'synthetic-health-cursor',
      value: 'current',
      updatedAt: '2026-12-15T16:06:00.000Z',
    });
    ready();
    await held;
  });
  try {
    await Promise.race([started, writer]);
    return await read();
  } finally {
    release();
    await writer;
  }
}

/** Hold a real exclusive SQLite lock only during a selected read. Observe
 * the native failure even if an application verification catches it. */
export async function withExclusiveReadLock<T>(
  database: SqlDatabase,
  peer: SqlDatabase,
  read: () => Promise<T>,
  failures: unknown[],
) {
  await peer.execute('BEGIN EXCLUSIVE');
  const execute = database.execute.bind(database);
  const transaction = database.transaction.bind(database);
  const observe = async <R>(work: () => Promise<R>) => {
    try {
      return await work();
    } catch (error) {
      failures.push(error);
      throw error;
    }
  };
  const readSpy = jest
    .spyOn(database, 'execute')
    .mockImplementation((...args) => observe(() => execute(...args)));
  const transactionSpy = jest
    .spyOn(database, 'transaction')
    .mockImplementation(operation => observe(() => transaction(operation)));
  try {
    return await read();
  } finally {
    readSpy.mockRestore();
    transactionSpy.mockRestore();
    await peer.execute('ROLLBACK');
  }
}
