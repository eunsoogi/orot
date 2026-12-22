import type {
  SqlDatabase,
  SqlExecutor,
  SqlTransaction,
  SqlValue,
} from '@orot/storage';
import { protectedSqlRead } from './guardedMutationBoundary';
import { screenReadStatement } from './screenReadCommitGate';

/** A read-only connection to the existing encrypted file. `close` resolves
 * only after the native handle is released; `interrupt` stops the running
 * native statement (sqlite3_interrupt). */
export type ScreenReaderHandle = SqlExecutor & {
  close(): void | Promise<void>;
  interrupt(): void;
};

const version = (rows: Array<Record<string, SqlValue>>) =>
  rows[0]?.data_version;

class ReaderFailure extends Error {}

/** A source check that throws (for example without a native driver) means
 * no reader: the read stays on the writer, exactly as before #4065. */
export function settled<T>(check: () => T): T | null {
  try {
    return check();
  } catch {
    return null;
  }
}
/** Every statement must be a read and runs on its own, so the reader never
 * holds a SQLite lock across JavaScript work and never delays a writer's
 * COMMIT beyond one native statement. Nested transactions only join. With
 * `single`, a second statement stops the attempt (`multi`). */
function statementDatabase(
  handle: ScreenReaderHandle,
  state: {
    failed: boolean;
    multi: boolean;
    interrupted: boolean;
    statements: number;
  },
  single: boolean,
): SqlDatabase {
  const execute: SqlExecutor['execute'] = async (sql, bindings) => {
    if (single && state.statements > 0) {
      state.multi = true;
      throw new ReaderFailure('A one-statement read issued another.');
    }
    state.statements++;
    if (!protectedSqlRead(sql)) {
      state.failed = true;
      throw new ReaderFailure('A screen read cannot write.');
    }
    try {
      // Each statement passes the commit gate, so it never holds the shared
      // lock while a writer COMMIT waits (#4065).
      return await screenReadStatement(
        () => handle.execute(sql, bindings),
        () => {
          state.interrupted = true;
          handle.interrupt();
        },
      );
    } catch (error) {
      // A commit interrupt does not retire the reader.
      if (
        state.interrupted ||
        /interrupt/i.test(String((error as Error)?.message))
      )
        state.interrupted = true;
      else state.failed = true;
      throw error;
    }
  };
  const joined: SqlTransaction = {
    execute,
    commit: () => ({ rows: [] }),
    rollback: () => ({ rows: [] }),
  };
  return { execute, transaction: work => work(joined) };
}

export type Outcome<T> = { value: T } | 'retry' | 'multi' | 'failed' | 'writer';

const dataVersion = async (
  handle: ScreenReaderHandle,
  state: { interrupted: boolean },
) =>
  version(
    (
      await screenReadStatement(
        () => handle.execute('PRAGMA data_version'),
        () => {
          state.interrupted = true;
          handle.interrupt();
        },
      )
    ).rows,
  );

export async function attempt<T>(
  reader: Promise<ScreenReaderHandle>,
  read: (database: SqlDatabase) => Promise<T>,
  single: boolean,
): Promise<Outcome<T>> {
  let handle: ScreenReaderHandle;
  try {
    handle = await reader;
  } catch {
    return 'failed';
  }
  const state = {
    failed: false,
    multi: false,
    interrupted: false,
    statements: 0,
  };
  // Restart a versioned projection after a commit instead of queueing its
  // full workload on the writer. The caller bounds retries across versions.
  const interrupted = single ? 'writer' : 'retry';
  let before: SqlValue | undefined;
  let value: T;
  try {
    // One SQLite statement always reads one committed state by itself, so a
    // one-statement read needs no version check (two fewer lock round trips).
    if (!single) before = await dataVersion(handle, state);
  } catch {
    return state.interrupted ? interrupted : 'failed';
  }
  try {
    value = await read(statementDatabase(handle, state, single));
  } catch {
    if (state.multi) return 'multi';
    if (state.interrupted) return interrupted;
    // A projection error gets the writer's own answer, as before; only a
    // failed reader statement, open or close retires the reader.
    return state.failed ? 'failed' : 'writer';
  }
  if (state.interrupted) return interrupted;
  if (state.failed) return 'failed';
  if (state.multi) return 'multi';
  if (single) return { value };
  try {
    // `data_version` changes exactly when another connection committed in
    // between. Unchanged, every statement saw the same committed state; if a
    // commit (a save or a deletion) landed, the result is discarded.
    return (await dataVersion(handle, state)) === before ? { value } : 'retry';
  } catch {
    return state.interrupted ? interrupted : 'failed';
  }
}
