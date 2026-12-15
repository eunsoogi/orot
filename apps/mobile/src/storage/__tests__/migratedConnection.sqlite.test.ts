import {
  withMigratedConnection,
  withReopenableDatabase,
  openMigratedConnection,
  openMigratedMemoryDatabase,
} from '../../../test-support/withMigratedDatabase';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';

const fs = require('node:fs') as { existsSync(filename: string): boolean };

// A file-backed FIFO must finish its pending work before its directory goes
// away. A plain in-memory close cannot detect a missing await on that path.
test.each(['return', 'reject'])('drains the queue before %s', async outcome => {
  const queue = openOpSqliteFileQueue();
  const error = new Error('synthetic rejection');
  const close = jest.spyOn(queue, 'close');
  const result = withMigratedConnection(queue, async fixture => {
    expect(fixture).toBe(queue);
    expect(fs.existsSync(fixture.filename)).toBe(true);
    const rows = await fixture.database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    if (outcome === 'reject') throw error;
    return 'finished';
  });
  if (outcome === 'reject') await expect(result).rejects.toBe(error);
  else await expect(result).resolves.toBe('finished');
  expect(close).toHaveBeenCalledTimes(1);
  expect(fs.existsSync(queue.filename)).toBe(false);
});

test('reopening keeps committed rows, retires the old connection and removes the file after rejection', async () => {
  const error = new Error('synthetic after reopen');
  let filename = '';
  await expect(
    withReopenableDatabase(async fixture => {
      filename = fixture.filename;
      const first = fixture.database;
      await first.execute('CREATE TABLE restart_proof (value INTEGER)');
      await first.execute('INSERT INTO restart_proof VALUES (42)');
      fixture.reopen();
      await expect(first.execute('SELECT 1')).rejects.toThrow();
      const result = await fixture.database.execute(
        'SELECT value FROM restart_proof',
      );
      expect(result.rows).toEqual([{ value: 42 }]);
      throw error;
    }),
  ).rejects.toBe(error);
  expect(fs.existsSync(filename)).toBe(false);
});

test('a fixture that cannot migrate never transfers an open file to the caller', async () => {
  const queue = openOpSqliteFileQueue();
  await queue.database.execute('PRAGMA user_version = 9999');
  await expect(openMigratedConnection(queue)).rejects.toThrow(/newer/);
  expect(fs.existsSync(queue.filename)).toBe(false);
});

test('the mounted owner receives a usable database and controls its close', async () => {
  const connection = await openMigratedMemoryDatabase();
  try {
    const result = await connection.database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    expect(result.rows.length).toBeGreaterThan(0);
  } finally {
    connection.close();
  }
  await expect(connection.database.execute('SELECT 1')).rejects.toThrow();
});

test('a retained reopen callback cannot recreate a closed file', async () => {
  const retired = await withReopenableDatabase(async ({ reopen }) => reopen);
  expect(retired).toThrow('The fixture has been closed.');
});

test('a failure between disconnect and reopen removes the database file', async () => {
  let filename = '';
  const fault = new Error('synthetic interrupted restart');
  await expect(
    withReopenableDatabase(async fixture => {
      filename = fixture.filename;
      fixture.disconnect();
      expect(() => fixture.database).toThrow('The fixture has been closed.');
      expect(fs.existsSync(filename)).toBe(true);
      throw fault;
    }),
  ).rejects.toBe(fault);
  expect(fs.existsSync(filename)).toBe(false);
});
