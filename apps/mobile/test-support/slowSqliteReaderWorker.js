/* global Atomics */
/**
 * Worker thread body for the screen read commit lock fixture: a read-only
 * connection whose statement steps one row every 5 ms, so it holds SQLite's
 * shared lock until it ends or the shared interrupt flag is set (standing in
 * for sqlite3_interrupt). Posts `holding` once the first row is read.
 */
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(workerData.file, { readOnly: true });
const flag = new Int32Array(workerData.flag);

parentPort.on('message', ({ sql }) => {
  const rows = [];
  // Like sqlite3_interrupt, an interrupt only stops a running statement.
  Atomics.store(flag, 0, 0);
  try {
    const it = db.prepare(sql).iterate();
    let started = false;
    for (const row of it) {
      if (!started) {
        started = true;
        parentPort.postMessage({ kind: 'holding' });
      }
      if (Atomics.load(flag, 0)) {
        it.return();
        throw new Error('interrupted');
      }
      rows.push({ ...row });
      Atomics.wait(flag, 0, 0, 5);
    }
    parentPort.postMessage({ kind: 'rows', rows });
  } catch (error) {
    parentPort.postMessage({ kind: 'error', message: String(error.message) });
  }
});
