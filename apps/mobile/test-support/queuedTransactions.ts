import type { SqlDatabase } from '@orot/storage';

/** The in-memory fixtures have no callback queue. Stock op-sqlite serializes
 * transactions per handle, but not independent execute calls. */
export function queuedTransactions(database: SqlDatabase): SqlDatabase {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    ...database,
    transaction(operation) {
      const result = tail.then(() => database.transaction(operation));
      tail = result.catch(() => {});
      return result;
    },
  };
}
