import type { SqlDatabase } from '@orot/storage';

/** Direct native work must finish before a scoped transaction begins.
 * Work admitted during that transaction waits for its terminal receipt. */
export function createDatabaseAdmission() {
  let sharedCount = 0;
  let exclusiveActive = false;
  const writers: (() => void)[] = [];
  const parked: (() => void)[] = [];
  const advance = () => {
    if (sharedCount === 0 && !exclusiveActive) writers.shift()?.();
  };
  const completeShared = () => {
    sharedCount--;
    advance();
  };
  const runShared = async <T>(run: () => T | PromiseLike<T>) => {
    try {
      return await run();
    } finally {
      completeShared();
    }
  };

  return {
    shared<T>(run: () => T | PromiseLike<T>): Promise<T> {
      if (exclusiveActive) {
        return new Promise((resolve, reject) => {
          parked.push(() => {
            runShared(run).then(resolve, reject);
          });
        });
      }
      // An ordinary running callback may itself call direct SQL. Do not park
      // it just because an exclusive writer is waiting for the callback to leave.
      sharedCount++;
      return runShared(run);
    },

    synchronous<T>(run: () => T): T {
      if (exclusiveActive)
        throw new Error(
          'Synchronous database control is unavailable during a database transaction.',
        );
      sharedCount++;
      let synchronous = true;
      try {
        const result = run();
        if (
          result &&
          typeof (result as unknown as PromiseLike<unknown>).then === 'function'
        ) {
          // Unclassified calls outside an exclusive slot preserve their exact return
          // ABI but still prevent an exclusive slot from overtaking known work.
          synchronous = false;
          Promise.resolve(result).then(completeShared, completeShared);
        }
        return result;
      } finally {
        if (synchronous) completeShared();
      }
    },

    exclusive<T>(run: () => Promise<T>): Promise<T> {
      return new Promise((resolve, reject) => {
        writers.push(() => {
          exclusiveActive = true;
          const finish = () => {
            exclusiveActive = false;
            const ready = parked.splice(0);
            // Register the entire shared batch before it can reenter or a
            // later exclusive writer can take their place.
            sharedCount += ready.length;
            for (const start of ready) start();
            advance();
          };
          Promise.resolve()
            .then(run)
            .then(
              value => {
                finish();
                resolve(value);
              },
              error => {
                finish();
                reject(error);
              },
            );
        });
        advance();
      });
    },
  };
}

// Only methods with a known Promise ABI can park; raw/sync/unknown control
// must not enter a different owner's transaction.
export const sharedAsyncSqlMethods = new Set([
  'executeRaw',
  'executeRawAsync',
  'executeAsync',
  'executeWithHostObjects',
  'executeBatch',
  'loadFile',
  'closeAsync',
  'flushPendingReactiveQueries',
]);
export const synchronousSqlHooks = new Set([
  'updateHook',
  'commitHook',
  'rollbackHook',
]);
export const synchronousTrackedSqlMethods = new Set([
  'executeSync',
  'executeRawSync',
  'reactiveExecute',
  'setReservedBytes',
  'interrupt',
  'attach',
  'detach',
  'loadExtension',
  'sync',
  'close',
  'delete',
]);

type TransactionBody = Parameters<SqlDatabase['transaction']>[0];

type GuardedTransaction = {
  readonly admission: () => Promise<boolean>;
  readonly stillCurrent?: () => boolean;
};

const guardedTransactions = new WeakMap<TransactionBody, GuardedTransaction>();

export function transactionAdmission(body: TransactionBody) {
  return guardedTransactions.get(body);
}

/** Associate a protection check with one exact callback through SQL facades. */
export function transactionWithAdmission(
  database: SqlDatabase,
  admission: () => Promise<boolean>,
  body: TransactionBody,
  stillCurrent?: () => boolean,
) {
  const operation: TransactionBody = async tx => {
    if (
      stillCurrent?.() === false ||
      !(await admission()) ||
      stillCurrent?.() === false
    ) {
      tx.rollback();
      return;
    }
    await body(tx);
  };
  guardedTransactions.set(operation, { admission, stillCurrent });
  return database.transaction(operation);
}
