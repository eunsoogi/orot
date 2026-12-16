import type { SqlResult, SqlValue } from '@orot/storage';

/**
 * One SQLite connection on its own worker thread, like op-sqlite's one native
 * thread per connection, so a writer and a reader in a measurement do not
 * share the Jest JS thread's CPU time. `executeSync` blocks the calling thread
 * until the worker answers (the pinned driver's synchronous BEGIN/COMMIT);
 * `execute` answers on a later turn. Statements run in submission order.
 */
type Reply = {
  id: number;
  rows?: Array<Record<string, SqlValue>>;
  rowsAffected?: number;
  error?: string;
  ms: number;
};
interface ThreadWorker {
  postMessage(message: unknown): void;
  terminate(): Promise<number>;
  unref(): void;
}
interface Port {
  on(event: 'message', listener: (reply: Reply) => void): void;
  close(): void;
}
const { Worker, MessageChannel, receiveMessageOnPort } =
  require('node:worker_threads') as {
    Worker: new (
      source: string,
      options: { eval: true; workerData: unknown; transferList: unknown[] },
    ) => ThreadWorker;
    MessageChannel: new () => { port1: Port; port2: Port };
    receiveMessageOnPort(port: Port): { message: Reply } | undefined;
  };

const thread = `
const { workerData, parentPort } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData.filename, { readOnly: workerData.readOnly });
for (const sql of workerData.setup) db.exec(sql);
const signal = new Int32Array(workerData.signal);
parentPort.on('message', ({ id, sql, bindings, sync }) => {
  const started = performance.now();
  let reply;
  try {
    const statement = db.prepare(sql);
    if (statement.columns().length)
      reply = { id, rows: statement.all(...bindings).map(row => ({ ...row })) };
    else
      reply = { id, rows: [], rowsAffected: Number(statement.run(...bindings).changes) };
  } catch (error) {
    reply = { id, error: String(error && error.message) };
  }
  reply.ms = performance.now() - started;
  (sync ? workerData.syncPort : workerData.asyncPort).postMessage(reply);
  if (sync) { Atomics.store(signal, 0, 1); Atomics.notify(signal, 0); }
});
`;

export function openSqliteThreadConnection(
  filename: string,
  options: { readOnly?: boolean; setup?: string[] } = {},
) {
  const signal = new SharedArrayBuffer(4);
  const syncChannel = new MessageChannel();
  const asyncChannel = new MessageChannel();
  const worker = new Worker(thread, {
    eval: true,
    workerData: {
      filename,
      readOnly: options.readOnly === true,
      setup: options.setup ?? [],
      signal,
      syncPort: syncChannel.port2,
      asyncPort: asyncChannel.port2,
    },
    transferList: [syncChannel.port2, asyncChannel.port2],
  });
  const waiting = new Map<number, (reply: Reply) => void>();
  asyncChannel.port1.on('message', reply => waiting.get(reply.id)?.(reply));
  let nextId = 0;
  /** Worker-side time of each statement, in ms. */
  let workerMs = 0;
  const settle = (reply: Reply): SqlResult => {
    workerMs += reply.ms;
    if (reply.error !== undefined) throw new Error(reply.error);
    return {
      rows: reply.rows ?? [],
      ...(reply.rowsAffected !== undefined && {
        rowsAffected: reply.rowsAffected,
      }),
    };
  };
  return {
    executeSync(sql: string, bindings: SqlValue[] = []): SqlResult {
      const state = new Int32Array(signal);
      Atomics.store(state, 0, 0);
      worker.postMessage({ id: nextId++, sql, bindings, sync: true });
      Atomics.wait(state, 0, 0, 30_000);
      const reply = receiveMessageOnPort(syncChannel.port1)?.message;
      if (!reply) throw new Error('The SQLite thread did not answer.');
      return settle(reply);
    },
    execute(sql: string, bindings: SqlValue[] = []): Promise<SqlResult> {
      const id = nextId++;
      return new Promise<SqlResult>((resolve, reject) => {
        waiting.set(id, reply => {
          waiting.delete(id);
          try {
            resolve(settle(reply));
          } catch (error) {
            reject(error);
          }
        });
        worker.postMessage({ id, sql, bindings, sync: false });
      });
    },
    workerMs: () => workerMs,
    async close() {
      syncChannel.port1.close();
      asyncChannel.port1.close();
      await worker.terminate();
    },
  };
}
