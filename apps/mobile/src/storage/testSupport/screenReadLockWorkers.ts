import type { SqlDatabase, SqlResult, SqlTransaction } from '@orot/storage';
import {
  configureScreenReads,
  observeScreenReads,
} from '../committedScreenRead';
import { openSqliteThreadConnection } from '../../../test-support/sqliteThreadConnection';
import { localDatabaseCommitWaitSql } from '../localDatabaseCommitWait';

declare const __dirname: string;

/**
 * Two SQLite connections on their own threads, like the native owner's one native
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
 * statement ends or is interrupted (interrupt generation, as in the driver).
 * The first read of all rows ends only by an interrupt or `release`. */
const heldRows = 100;
const slowReaderFile = path.join(
  __dirname,
  '../../../test-support/slowSqliteReaderWorker.js',
);

export function screenReadLockFixture(
  options: {
    writerSetup?: string[];
    onDispatch?(sql: string): void;
    /** Time from a COMMIT call to its lock request (journal work on device). */
    lockRequestDelayMs?: number;
    /** Time the reader thread takes to start a statement handed to it. */
    readerStartDelayMs?: number;
  } = {},
) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'screen-read-lock-'));
  const file = path.join(directory, 'synthetic.sqlite');
  const seed = new DatabaseSync(file);
  seed.exec(
    `CREATE TABLE t(v INTEGER); CREATE TABLE big(b BLOB); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${heldRows}) INSERT INTO t SELECT i FROM n;`,
  );
  seed.close();
  const flag = new SharedArrayBuffer(4);
  const released = new SharedArrayBuffer(4);
  const release = () => {
    Atomics.store(new Int32Array(released), 0, 1);
    Atomics.notify(new Int32Array(released), 0);
  };
  const reader = new Worker(slowReaderFile, {
    workerData: {
      file,
      flag,
      released,
      heldRows,
      startDelayMs: options.readerStartDelayMs ?? 0,
    },
  });
  const dispatched: string[] = [];
  type Waiting = {
    resolve(result: SqlResult): void;
    reject(error: Error): void;
    onHolding?: () => void;
  };
  const waiting = new Map<unknown, Waiting>();
  reader.on('message', message => {
    const entry = waiting.get(message.id);
    if (!entry) return;
    if (message.kind === 'holding') return entry.onHolding?.();
    waiting.delete(message.id);
    if (message.kind === 'rows') entry.resolve({ rows: message.rows as never });
    else entry.reject(new Error(String(message.message)));
  });
  // The writer with the app's 120 ms commit wait, on its own thread.
  const writer = openSqliteThreadConnection(file, {
    setup: [localDatabaseCommitWaitSql, ...(options.writerSetup ?? [])],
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

  /** A native-owner-shaped writer: `commit` inside the callback is synchronous,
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
          if (options.lockRequestDelayMs)
            Atomics.wait(
              new Int32Array(new SharedArrayBuffer(4)),
              0,
              0,
              options.lockRequestDelayMs,
            );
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

  /** The reader handle. Each statement goes to the reader thread at once
   * and waits there in arrival order, as in the native owner's native queue.
   * `onHolding` runs once a statement holds its shared lock. */
  let nextId = 0;
  const handle = (onHolding?: () => void) => ({
    execute: (sql: string) =>
      new Promise<SqlResult>((resolve, reject) => {
        const id = nextId++;
        waiting.set(id, { resolve, reject, onHolding });
        dispatched.push(sql);
        const handedOver = Atomics.load(new Int32Array(flag), 0);
        reader.postMessage({ id, sql, handedOver });
        options.onDispatch?.(sql);
      }),
    // Stops every statement handed over before now, at once.
    interrupt: () => {
      Atomics.add(new Int32Array(flag), 0, 1);
      Atomics.notify(new Int32Array(flag), 0);
      release();
    },
    close: () => {},
  });

  return {
    native,
    writeSync,
    writerLog,
    handle,
    /** Lets the held read end by itself, without an interrupt. */
    release,
    /** SQL of the reader statements handed to the reader thread so far. */
    dispatched: () => [...dispatched],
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

/** Makes the fixture's slow reader the production screen reader of `owner`;
 * returns which connection answered each screen read. */
export function installLockFixtureReader(
  fixture: ReturnType<typeof screenReadLockFixture>,
  owner: SqlDatabase,
  onHolding: () => void,
) {
  const served: string[] = [];
  configureScreenReads({
    currentWriter: () => owner,
    isCurrentOwner: candidate => candidate === owner,
    readKey: async () => 'synthetic-key',
    open: () => fixture.handle(onHolding),
  });
  observeScreenReads(by => served.push(by));
  return served;
}

/** Resolves `holding` once a reader statement holds its shared lock. */
export function holdingSignal() {
  let signal!: () => void;
  const holding = new Promise<void>(resolve => (signal = resolve));
  return { holding, signal };
}
