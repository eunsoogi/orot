import type { SqlDatabase, SqlTransaction } from '@orot/storage';

/** Commits one record write after every `every` statements that the app runs,
 * as an import that goes on during an answer does. It changes the open database
 * in place, so the app needs no other connection. */
export function recordWritesDuringRun(
  database: SqlDatabase,
  every: number,
  write: (count: number) => Promise<unknown>,
) {
  const execute = database.execute.bind(database);
  const transaction = database.transaction.bind(database);
  let statements = 0;
  let writes = 0;
  let writing: Promise<unknown> | undefined;
  const seen = () => {
    // The statements of the write itself do not start another one.
    if (writing || ++statements < every) return;
    statements = 0;
    writing = write(writes++).finally(() => {
      writing = undefined;
    });
  };
  database.execute = (query, parameters) => {
    seen();
    return execute(query, parameters);
  };
  database.transaction = operation =>
    transaction(tx => {
      const counted: SqlTransaction = {
        execute(query, parameters) {
          seen();
          return tx.execute(query, parameters);
        },
        commit: () => tx.commit(),
        rollback: () => tx.rollback(),
      };
      return operation(counted);
    });
  return {
    /** Ends the writes and returns how many the app committed. */
    async stop() {
      database.execute = execute;
      database.transaction = transaction;
      await writing;
      return writes;
    },
  };
}
