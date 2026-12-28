import type { SqlDatabase } from '@orot/storage';

export type SaveMoment = 'in-write' | 'after-commit';

/** On the device a statement of its own waits for a write that is still open.
 * The test database would run it inside that write and undo it with it. */
export function statementsWaitForOpenWrite(connection: SqlDatabase) {
  const run = connection.transaction.bind(connection);
  const execute = connection.execute.bind(connection);
  let open: Promise<unknown> = Promise.resolve();
  connection.transaction = work => {
    const pending = run(work);
    open = pending.catch(() => {});
    return pending;
  };
  connection.execute = async (sql, params) => {
    await open;
    return execute(sql, params);
  };
}

/** Runs `interrupt` once: inside the first write that `statement` matches, before
 * its commit, or right after that write is stored. */
export function interruptSavedWrite(
  connection: SqlDatabase,
  input: {
    readonly statement: RegExp;
    readonly moment: SaveMoment;
    readonly armed: () => boolean;
    /** Right after the write it may also change other rows. */
    readonly interrupt: () => void | Promise<void>;
    readonly onCommit?: () => void;
  },
) {
  const run = connection.transaction.bind(connection);
  let done = false;
  const interrupt = () => {
    done = true;
    return input.interrupt();
  };
  connection.transaction = async work => {
    let wrote = false;
    const result = await run(tx =>
      work({
        ...tx,
        commit() {
          input.onCommit?.();
          return tx.commit();
        },
        async execute(sql, params) {
          const value = await tx.execute(sql, params);
          if (!done && input.armed() && input.statement.test(sql)) {
            wrote = true;
            if (input.moment === 'in-write') interrupt();
          }
          return value;
        },
      }),
    );
    if (wrote && !done && input.moment === 'after-commit') await interrupt();
    return result;
  };
}
