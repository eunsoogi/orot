import type { SqlDatabase, SqlResult, SqlTransaction } from '@orot/storage';
import { localDatabaseCommitWaitSql } from '../localDatabaseCommitWait';

/**
 * Two SQLite connections on their own threads, like op-sqlite's one native
 * thread per connection: a slow read-only reader and the writer. The writer
 * answers synchronously (the main thread blocks on Atomics), so a COMMIT can
 * be synchronous as in the pinned driver, while the reader keeps running.
 * Synthetic file in the OS temp directory; nothing is kept.
 */
type Message = { kind: string; [key: string]: unknown };
interface FixtureWorker {
  postMessage(message: unknown, transfer?: unknown[]): void;
  on(event: 'message', listener: (message: Message) => void): void;
  terminate(): Promise<number>;
}
const { Worker, MessageChannel, receiveMessageOnPort } =
  require('node:worker_threads') as {
    Worker: new (
      source: string,
      options: { eval: true; workerData: unknown; transferList?: unknown[] },
    ) => FixtureWorker;
    MessageChannel: new () => { port1: unknown; port2: unknown };
    receiveMessageOnPort(port: unknown): { message: Message } | undefined;
  };
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');

/** Steps one row every 5 ms, holding SQLite's shared lock until the
 * statement ends or the interrupt flag (sqlite3_interrupt) is set. */
const slowReader = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData.file, { readOnly: true });
const flag = new Int32Array(workerData.flag);
parentPort.on('message', ({ sql }) => {
  const rows = [];
  Atomics.store(flag, 0, 0);
  try {
    const it = db.prepare(sql).iterate();
    let started = false;
    for (const row of it) {
      if (!started) { started = true; parentPort.postMessage({ kind: 'holding' }); }
      if (Atomics.load(flag, 0)) { it.return(); throw new Error('interrupted'); }
      rows.push({ ...row });
      Atomics.wait(flag, 0, 0, 5);
    }
    parentPort.postMessage({ kind: 'rows', rows });
  } catch (error) {
    parentPort.postMessage({ kind: 'error', message: String(error.message) });
  }
});
`;

/** The writer with the app's 120 ms commit wait. */
const writer = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData.file);
db.exec(workerData.wait);
const signal = new Int32Array(workerData.signal);
parentPort.on('message', ({ sql }) => {
  const started = Date.now();
  let reply;
  try {
    reply = { kind: 'ok', rows: db.prepare(sql).all().map(row => ({ ...row })), ms: Date.now() - started };
  } catch (error) {
    reply = { kind: 'failed', message: String(error.message), ms: Date.now() - started };
  }
  workerData.port.postMessage(reply);
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
});
`;

export function screenReadLockFixture() {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'screen-read-lock-'));
  const file = path.join(directory, 'synthetic.sqlite');
  const seed = new DatabaseSync(file);
  seed.exec(
    'CREATE TABLE t(v INTEGER); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100) INSERT INTO t SELECT i FROM n;',
  );
  seed.close();
  const flag = new SharedArrayBuffer(4);
  const reader = new Worker(slowReader, {
    eval: true,
    workerData: { file, flag },
  });
  let onReader: ((message: Message) => void) | undefined;
  reader.on('message', message => onReader?.(message));
  const signal = new SharedArrayBuffer(4);
  const { port1, port2 } = new MessageChannel();
  const write = new Worker(writer, {
    eval: true,
    workerData: { file, wait: localDatabaseCommitWaitSql, signal, port: port2 },
    transferList: [port2],
  });
  const writerLog: Array<{ sql: string; kind: string; ms: number }> = [];

  /** Runs one writer statement and blocks until it answers. */
  function writeSync(sql: string): SqlResult {
    const state = new Int32Array(signal);
    Atomics.store(state, 0, 0);
    write.postMessage({ sql });
    Atomics.wait(state, 0, 0, 10_000);
    const reply = receiveMessageOnPort(port1)?.message;
    if (!reply) throw new Error('The writer did not answer.');
    writerLog.push({ sql, kind: reply.kind, ms: Number(reply.ms) });
    if (reply.kind !== 'ok') throw new Error(String(reply.message));
    return { rows: reply.rows as never };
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
      await write.terminate();
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}
