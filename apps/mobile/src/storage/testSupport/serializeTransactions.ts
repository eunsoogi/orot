import type { SqlDatabase } from '@orot/storage';

/** The device database runs one transaction at a time; the test one does not. */
export function serializeTransactions(database: SqlDatabase) {
  const execute = database.transaction.bind(database);
  let idle = Promise.resolve();
  database.transaction = work => {
    const pending = idle.then(() => execute(work));
    idle = pending.then(
      () => {},
      () => {},
    );
    return pending;
  };
}
