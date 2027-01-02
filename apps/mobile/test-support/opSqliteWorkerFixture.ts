import type { SqlResult, SqlValue } from '@orot/storage';
import { officialDatabaseFacade } from '../src/storage/officialDatabaseFacade';
import { opSqliteWorkerSource } from './opSqliteWorkerSource';
const { Worker } = require('node:worker_threads');
export interface WorkerTrace {
  id: number;
  kind: 'aggregate' | 'statement' | 'transaction';
  phase: 'start' | 'end';
  at: number;
  failed?: boolean;
}

/** Actual shipping app-owned transaction facade with a Node Worker per connection.
 * Sync transaction ACK blocks the JS caller like native executeSync; this is
 * scheduling/visibility evidence, not SQLCipher or Hermes performance evidence. */
export function openOpSqliteWorker(file: string, readOnly: boolean) {
  const worker = new Worker(opSqliteWorkerSource, {
    eval: true,
    workerData: { path: file, readOnly },
  });
  let nextId = 0;
  let closed = false;
  let onTrace: ((event: WorkerTrace) => void) | undefined;
  const events: WorkerTrace[] = [];
  const pending = new Map<
    number,
    { resolve(value: SqlResult): void; reject(error: Error): void }
  >();
  const exited = new Promise<number>((resolve) => worker.once('exit', resolve));
  worker.on('error', (error: Error) => {
    for (const item of pending.values()) item.reject(error);
    pending.clear();
  });
  worker.on(
    'message',
    (message: { trace?: WorkerTrace; id: number; error?: string; result: SqlResult }) => {
      if (message.trace) {
        events.push(message.trace);
        onTrace?.(message.trace);
        return;
      }
      const item = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) item?.reject(new Error(message.error));
      else item?.resolve(message.result);
    },
  );
  function request(query: string, bindings?: SqlValue[]) {
    if (closed) return Promise.reject(new Error('Connection is closed.'));
    const id = ++nextId;
    return new Promise<SqlResult>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, query, bindings });
    });
  }
  const native = {
    execute: request,
    executeSync(query: string) {
      if (!/^(BEGIN TRANSACTION;|COMMIT;|ROLLBACK;)$/.test(query))
        throw new Error('Only transaction controls use synchronous ACK in this fixture.');
      const ack = new SharedArrayBuffer(2052);
      const state = new Int32Array(ack, 0, 1);
      worker.postMessage({ id: ++nextId, query, ack });
      Atomics.wait(state, 0, 0);
      if (Atomics.load(state, 0) === 2)
        throw new Error(String.fromCharCode(...new Uint8Array(ack, 4)).replace(/\0.*$/, ''));
      return { rows: [] };
    },
    flushPendingReactiveQueries: async () => undefined,
  };
  async function close() {
    closed = true;
    const id = ++nextId;
    await new Promise<void>((resolve, reject) => {
      pending.set(id, { resolve: () => resolve(), reject });
      worker.postMessage({ id, close: true });
    });
    return exited;
  }
  const database = officialDatabaseFacade({
    execute: native.execute,
    executeSync: native.executeSync,
    async beginOwnedTransaction() {
      await native.execute('BEGIN TRANSACTION;');
      return {
        execute: native.execute,
        async finish(commit) {
          await native.execute(commit ? 'COMMIT;' : 'ROLLBACK;');
          return { outcome: commit ? 'committed' : 'rolled_back', controlCode: 0 };
        },
        finishSync(commit) {
          native.executeSync(commit ? 'COMMIT;' : 'ROLLBACK;');
          return { outcome: commit ? 'committed' : 'rolled_back', controlCode: 0 };
        },
        release() {},
      };
    },
    selectOwnedTransactions() {
      if (closed) throw new Error('Connection is closed.');
    },
    async closeOwnedPhysical() {
      await close();
    },
    interrupt() {
      throw new Error('This Node fixture has no native interruption transport.');
    },
  });
  return {
    database,
    events,
    observe(callback?: (event: WorkerTrace) => void) {
      onTrace = callback;
    },
    close,
  };
}
