/* global Atomics, SharedArrayBuffer */
/**
 * Worker thread body for the screen read commit lock fixture: a read-only
 * connection whose statement steps one row every 5 ms, so it holds SQLite's
 * shared lock until it ends or is interrupted. The first read of all rows
 * does not end by itself: it stays on its last row until it is interrupted or
 * the test releases it, however late the test thread runs. Posts `holding`
 * once the first row is read. Like the pinned driver
 * (`OrotStatementInterrupt.hpp`), each statement carries the interrupt
 * generation from when it was handed over; an interrupt after that stops it,
 * running or not yet started.
 */
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(workerData.file, { readOnly: true });
const generation = new Int32Array(workerData.flag);
const released = new Int32Array(workerData.released);
const pause = new Int32Array(new SharedArrayBuffer(4));

parentPort.on('message', ({ id, sql, handedOver }) => {
  const rows = [];
  const interrupted = () => Atomics.load(generation, 0) !== handedOver;
  if (workerData.startDelayMs)
    Atomics.wait(pause, 0, 0, workerData.startDelayMs);
  try {
    if (interrupted()) throw new Error('interrupted');
    const it = db.prepare(sql).iterate();
    let started = false;
    for (const row of it) {
      if (!started) {
        started = true;
        parentPort.postMessage({ id, kind: 'holding' });
      }
      if (interrupted()) {
        it.return();
        throw new Error('interrupted');
      }
      rows.push({ ...row });
      Atomics.wait(generation, 0, handedOver, 5);
      if (rows.length === workerData.heldRows) {
        Atomics.wait(released, 0, 0);
        if (interrupted()) {
          it.return();
          throw new Error('interrupted');
        }
      }
    }
    parentPort.postMessage({ id, kind: 'rows', rows });
  } catch (error) {
    parentPort.postMessage({
      id,
      kind: 'error',
      message: String(error.message),
    });
  }
});
