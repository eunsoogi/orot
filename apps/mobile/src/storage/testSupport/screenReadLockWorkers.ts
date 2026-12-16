import type { SqlDatabase, SqlResult, SqlTransaction } from '@orot/storage';
import { openSqliteThreadConnection } from '../../../test-support/sqliteThreadConnection';
import { localDatabaseCommitWaitSql } from '../localDatabaseCommitWait';

declare const __dirname: string;

/**
 * Two SQLite connections on their own threads, like op-sqlite's one native
 * thread per connection: a slow read-only reader and the writer. The writer
 * answers synchronously (the main thread blocks on Atomics), so a COMMIT can
 * be synchronous as in the pinned driver, while the reader keeps running.
 * Synthetic file in the OS temp directory; nothing is kept.
 */
type Message = { kind: string; [key: string]: unknown };
interface FixtureWorker {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (message: Message) => void): void;
  terminate(): Promise<number>;
}
const { Worker } = require('node:worker_threads') as {
  Worker: new (file: string, options: { workerData: unknown }) => FixtureWorker;
};
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');

/** Steps one row every 5 ms, holding SQLite's shared lock until the
 * statement ends or the interrupt flag (sqlite3_interrupt) is set. */
const slowReaderFile = path.join(
  __dirname,
  '../../../test-support/slowSqliteReaderWorker.js',
);

export function screenReadLockFixture() {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'screen-read-lock-'));
  const file = path.join(directory, 'synthetic.sqlite');
  const seed = new DatabaseSync(file);
  seed.exec(
    'CREATE TABLE t(v INTEGER); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100) INSERT INTO t SELECT i FROM n;',
  );
  seed.close();
  const flag = new SharedArrayBuffer(4);
  const reader = new Worker(slowReaderFile, { workerData: { file, flag } });
  let onReader: ((message: Message) => void) | undefined;
  reader.on('message', message => onReader?.(message));
  // The writer with the app's 120 ms commit wait, on its own thread.
  const writer = openSqliteThreadConnection(file, {
    setup: [localDatabaseCommitWaitSql],
  });
  const writerLog: Array<{ sql: string; kind: string }> = [];

  /** Runs one writer statement and blocks until it answers. */
  function writeSync(sql: string): SqlResult {
    try {
      const result = writer.executeSync(sql);
      writerLog.push({ sql, kind: 'ok' });
      return result;
    } catch (error) {
      writerLog.push({ sql, kind: 'failed' });
      throw error;
    }
  }

  /** An op-sqlite shaped writer: `commit` inside the callback is synchronous,
   * otherwise the driver commits right after the callback. */
  const native: SqlDatabase = {
    execute: async (sql, bindings) => {
      if (bindings?.length) throw new Error('No bindings in this fixture.');
      return writeSync(sql);
    },
    transaction: async work => {
      writeSync('BEGIN');
      let finalized = false;
      const tx: SqlTransaction = {
        execute: native.execute,
        commit: () => {
          finalized = true;
          return writeSync('COMMIT');
        },
        rollback: () => {
          finalized = true;
          return writeSync('ROLLBACK');
        },
      };
      try {
        await work(tx);
        if (!finalized) tx.commit();
      } catch (error) {
        if (!finalized) tx.rollback();
        throw error;
      }
    },
  };

  /** The reader handle; statements queue on its one thread, as in
   * op-sqlite. `onHolding` runs once a statement holds its shared lock. */
  let queue: Promise<unknown> = Promise.resolve();
  const runReader = (sql: string, onHolding?: () => void) =>
    new Promise<SqlResult>((resolve, reject) => {
      onReader = message => {
        if (message.kind === 'holding') return onHolding?.();
        onReader = undefined;
        if (message.kind === 'rows') resolve({ rows: message.rows as never });
        else reject(new Error(String(message.message)));
      };
      reader.postMessage({ sql });
    });
  const handle = (onHolding?: () => void) => ({
    execute: (sql: string) => {
      const run = queue.then(() => runReader(sql, onHolding));
      queue = run.catch(() => undefined);
      return run;
    },
    interrupt: () => Atomics.store(new Int32Array(flag), 0, 1),
    close: () => {},
  });

  return {
    native,
    writeSync,
    writerLog,
    handle,
    /** Values committed to the file, read by a fresh connection. */
    committed(sql: string) {
      const check = new DatabaseSync(file, { readOnly: true });
      try {
        return check
          .prepare(sql)
          .all()
          .map((row: object) => ({ ...row }));
      } finally {
        check.close();
      }
    },
    async close() {
      await reader.terminate();
      await writer.close();
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}
