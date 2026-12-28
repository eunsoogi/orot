import type { SqlDatabase, SqlResult, SqlValue } from '@orot/storage';
import { reuseStatements } from './reusedSqliteStatements';
import { openSqliteThreadConnection } from './sqliteThreadConnection';

declare const __dirname: string;

const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { setImmediate: nextTurn } = require('node:timers');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

/** Uses the installed shipping JS transaction scheduler, not a copied lock.
 * The proxy models one native FIFO over a real synthetic file database. SQL runs
 * on Node's JS thread here, so timings cannot prove native worker/Hermes costs.
 * With `threaded`, SQL runs on the connection's own worker thread instead, as
 * op-sqlite runs each connection on its own native thread. */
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
  let afterSubmit: ((query: string) => void) | undefined;
  let beforeWorker: ((query: string) => Promise<void>) | undefined;
  let worker: ((query: string, elapsedMs: number) => void) | undefined;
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
    execute(query: string, bindings?: SqlValue[]) {
      const aggregate = query.includes('WITH days(date, from_key, to_key)');
      if (aggregate) mark('aggregate_submitted');
      const executeOnThread = async () => {
        const started = performance.now();
        const value = await thread!.execute(query, bindings);
        worker?.(query, performance.now() - started);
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
                  const value = executeSync(query, bindings);
                  worker?.(query, performance.now() - started);
                  if (aggregate) mark('aggregate_worker_end');
                  resolve(value);
                } catch (error) {
                  reject(error);
                }
              });
            });
      const result = tail.then(() =>
        beforeWorker
          ? beforeWorker(query).then(executeOnTurn)
          : executeOnTurn(),
      );
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      afterSubmit?.(query);
      return result;
    },
    flushPendingReactiveQueries: async () => undefined,
    close: () => (thread ? thread.close() : handle.close()),
  };
  // Compile the installed dependency without changing it or Jest's transforms.
  const source = fs.readFileSync(
    path.join(
      __dirname,
      '../node_modules/@op-engineering/op-sqlite/src/functions.ts',
    ),
    'utf8',
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports: { open?: (options: { name: string }) => SqlDatabase } = {};
  runInNewContext(compiled, {
    exports,
    require: (name: string) => {
      if (name === 'react-native')
        return { NativeModules: {}, Platform: { OS: 'ios' } };
      throw new Error(`Unexpected dependency: ${name}`);
    },
    global: { __OPSQLiteProxy: { open: () => native } },
    setImmediate: nextTurn,
  });
  const database = exports.open!({ name: 'synthetic.sqlite' });
  return {
    database,
    filename,
    events,
    mark,
    delayWorker(callback?: (query: string) => Promise<void>) {
      beforeWorker = callback;
    },
    observeWorker(callback?: (query: string, elapsedMs: number) => void) {
      worker = callback;
    },
    observeControl(callback?: (query: string) => void) {
      afterControl = callback;
    },
    observeSubmit(callback?: (query: string) => void) {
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
