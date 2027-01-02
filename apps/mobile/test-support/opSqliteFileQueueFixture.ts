import { beginNodeFixtureOwnedTransaction } from './nodeFixtureOwnedTransaction';
import type { SqlResult, SqlValue } from '@orot/storage';
import { officialDatabaseFacade } from '../src/storage/officialDatabaseFacade';
import { reuseStatements } from './reusedSqliteStatements';
import { openSqliteThreadConnection } from './sqliteThreadConnection';

const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { setImmediate: nextTurn } = require('node:timers');

/** Uses the shipping app-owned JS transaction scheduler, not a copied lock.
 * The proxy models one native FIFO over a real synthetic file database. SQL runs
 * on Node's JS thread here, so timings cannot prove native worker/Hermes costs.
 * With `threaded`, SQL runs on the connection's own worker thread instead, as
 * the official app adapter runs each connection on its own native worker. */
export function openOpSqliteFileQueue(options: { threaded?: boolean } = {}) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'active-tool-queue-'));
  const filename = path.join(directory, 'synthetic.sqlite');
  const thread = options.threaded
    ? openSqliteThreadConnection(filename)
    : undefined;
  const handle = thread ? undefined : new DatabaseSync(filename);
  const prepare = handle && reuseStatements(handle);
  const events: { event: string; at: number }[] = [];
  const mark = (event: string) => events.push({ event, at: performance.now() });
  let afterControl: ((query: string) => void) | undefined;
  let afterSubmit: ((query: string, bindings?: SqlValue[]) => void) | undefined;
  let beforeWorker: ((query: string) => Promise<void>) | undefined;
  let worker:
    | ((query: string, elapsedMs: number, ownedControl: boolean) => void)
    | undefined;
  let tail = Promise.resolve();
  function executeSync(query: string, bindings: SqlValue[] = []): SqlResult {
    if (thread) return thread.executeSync(query, bindings);
    const statement = prepare!(query);
    if (statement.columns().length) return { rows: statement.all(...bindings) };
    const result = statement.run(...bindings);
    return { rows: [], rowsAffected: Number(result.changes) };
  }
  const native = {
    executeSync(query: string, bindings?: SqlValue[]) {
      if (!/^(BEGIN|COMMIT|ROLLBACK)/.test(query))
        return executeSync(query, bindings);
      mark(query);
      const result = executeSync(query, bindings);
      afterControl?.(query);
      return result;
    },
    execute(query: string, bindings?: SqlValue[], ownedControl = false) {
      const control = /^(BEGIN|COMMIT|ROLLBACK)/.test(query);
      const aggregate = query.includes('WITH days(date, from_key, to_key)');
      if (aggregate) mark('aggregate_submitted');
      const executeOnThread = async () => {
        const started = performance.now();
        if (control) mark(query);
        const value = await thread!.execute(query, bindings);
        if (control) afterControl?.(query);
        worker?.(query, performance.now() - started, ownedControl);
        return value;
      };
      const executeOnTurn = () =>
        thread
          ? executeOnThread()
          : new Promise<SqlResult>((resolve, reject) => {
              nextTurn(() => {
                try {
                  if (aggregate) mark('aggregate_worker_start');
                  const started = performance.now();
                  if (control) mark(query);
                  const value = executeSync(query, bindings);
                  if (control) afterControl?.(query);
                  worker?.(query, performance.now() - started, ownedControl);
                  if (aggregate) mark('aggregate_worker_end');
                  resolve(value);
                } catch (error) {
                  reject(error);
                }
              });
            });
      const result = tail.then(() =>
        beforeWorker && !ownedControl
          ? beforeWorker(query).then(executeOnTurn)
          : executeOnTurn(),
      );
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      // Native-owned controls retain physical timing and settlement observations.
      // App-issued statements (including manual controls) retain the old domain hook.
      if (!ownedControl) afterSubmit?.(query, bindings);
      return result;
    },
    flushPendingReactiveQueries: async () => undefined,
    close: () => (thread ? thread.close() : handle.close()),
  };
  const database = officialDatabaseFacade({
    execute: native.execute,
    executeSync: native.executeSync,
    beginOwnedTransaction: () =>
      beginNodeFixtureOwnedTransaction(native, query =>
        native.execute(query, undefined, true),
      ),
    selectOwnedTransactions() {},
    async closeOwnedPhysical() {
      await tail;
      await native.close();
    },
    interrupt() {
      throw new Error(
        'This Node fixture has no native interruption transport.',
      );
    },
  });
  return {
    database,
    filename,
    events,
    mark,
    delayWorker(callback?: (query: string) => Promise<void>) {
      beforeWorker = callback;
    },
    observeWorker(
      callback?: (
        query: string,
        elapsedMs: number,
        ownedControl: boolean,
      ) => void,
    ) {
      worker = callback;
    },
    observeControl(callback?: (query: string) => void) {
      afterControl = callback;
    },
    observeSubmit(callback?: (query: string, bindings?: SqlValue[]) => void) {
      afterSubmit = callback;
    },
    async close() {
      await tail;
      if (thread) await thread.close();
      else handle.close();
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}
