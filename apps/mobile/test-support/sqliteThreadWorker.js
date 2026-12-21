/* global Atomics, performance */
/**
 * Worker thread body for `sqliteThreadConnection.ts`: one node:sqlite
 * connection that runs statements in arrival order. Synchronous requests
 * answer on `syncPort` and wake the caller blocked on `signal`.
 */
const { workerData, parentPort } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(workerData.filename, {
  readOnly: workerData.readOnly,
});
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
      reply = {
        id,
        rows: [],
        rowsAffected: Number(statement.run(...bindings).changes),
      };
  } catch (error) {
    reply = { id, error: String(error && error.message) };
  }
  reply.ms = performance.now() - started;
  (sync ? workerData.syncPort : workerData.asyncPort).postMessage(reply);
  if (sync) {
    Atomics.store(signal, 0, 1);
    Atomics.notify(signal, 0);
  }
});
