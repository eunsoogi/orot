import type {
  SqlDatabase,
  SqlExecutor,
  SqlTransaction,
  SqlValue,
} from '@orot/storage';
import { protectedSqlRead } from './guardedMutationBoundary';

/** A read-only connection to the existing encrypted file. `close` resolves
 * only after the native handle is released. */
export type ScreenReaderHandle = SqlExecutor & {
  close(): void | Promise<void>;
};

export type ScreenReadSource = {
  /** True when `owner` is a facade of the current, fully opened writer. */
  isCurrentOwner(owner: SqlDatabase): boolean;
  /** The current writer identity; a new identity never reuses a reader. */
  currentWriter(): object | null;
  readKey(): Promise<string | null>;
  open(key: string): ScreenReaderHandle;
};

type Reader = {
  writer: object;
  handle: Promise<ScreenReaderHandle>;
  inFlight: Set<Promise<unknown>>;
};

let source: ScreenReadSource | undefined;
let reader: Reader | undefined;
let suspended = 0;
let observer: ((served: 'reader' | 'writer') => void) | undefined;
/** Test and diagnostics hook: which connection answered each screen read. */
export function observeScreenReads(
  listener?: (served: 'reader' | 'writer') => void,
) {
  observer = listener;
}
const maxAttempts = 3;
const version = (rows: Array<Record<string, SqlValue>>) =>
  rows[0]?.data_version;

/** Installs the production reader. Without one every read stays on the writer. */
export function configureScreenReads(next: ScreenReadSource | undefined) {
  source = next;
  closeScreenReader().catch(() => undefined);
}

const closing = new Set<Promise<void>>();
function retire(current: Reader) {
  if (reader === current) reader = undefined;
  const closed = Promise.allSettled(current.inFlight).then(() =>
    current.handle.then(
      handle => handle.close(),
      () => undefined,
    ),
  );
  closing.add(closed);
  closed.then(
    () => closing.delete(closed),
    () => closing.delete(closed),
  );
  return closed;
}

/** Closes the reader after its running reads end, including a reader that is
 * already closing; a close without a native receipt rejects. A later read
 * reopens it. */
export async function closeScreenReader() {
  if (reader) retire(reader).catch(() => undefined);
  const pending = [...closing];
  await Promise.all(pending);
}

/**
 * Data clear, restore, backup and database close run `work` with the reader
 * closed. Until `work` settles no reader opens, so no read reaches the old
 * file; screen reads run on the writer exactly as before #4065.
 */
export async function suspendScreenReads<T>(work: () => Promise<T>) {
  suspended++;
  try {
    await closeScreenReader();
    return await work();
  } finally {
    suspended--;
  }
}

function acquire(writer: object, from: ScreenReadSource) {
  if (reader && reader.writer !== writer) retire(reader).catch(() => undefined);
  if (reader) return reader;
  const handle = from.readKey().then(async key => {
    if (!key) throw new Error('The database key is unavailable.');
    const opened = from.open(key);
    // Connection-local only: never spill a derived health sort to disk.
    try {
      await opened.execute('PRAGMA temp_store = MEMORY');
    } catch (error) {
      await Promise.resolve(opened.close()).catch(() => undefined);
      throw error;
    }
    return opened;
  });
  reader = { writer, handle, inFlight: new Set() };
  return reader;
}

class ReaderFailure extends Error {}

/** A source check that throws (for example without a native driver) means
 * no reader: the read stays on the writer, exactly as before #4065. */
function settled<T>(check: () => T): T | null {
  try {
    return check();
  } catch {
    return null;
  }
}
const ownerIsCurrent = (from: ScreenReadSource, owner: SqlDatabase) =>
  settled(() => from.isCurrentOwner(owner)) === true;

/** Every statement must be a read and runs on its own, so the reader never
 * holds a SQLite lock across JavaScript work and never delays a writer's
 * COMMIT beyond one native statement. Nested transactions only join. */
function statementDatabase(
  handle: ScreenReaderHandle,
  failed: () => void,
): SqlDatabase {
  const execute: SqlExecutor['execute'] = async (sql, bindings) => {
    if (!protectedSqlRead(sql)) {
      failed();
      throw new ReaderFailure('A screen read cannot write.');
    }
    try {
      return await handle.execute(sql, bindings);
    } catch (error) {
      failed();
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

type Outcome<T> = { value: T } | 'retry' | 'failed' | 'writer';

async function attempt<T>(
  current: Reader,
  read: (database: SqlDatabase) => Promise<T>,
): Promise<Outcome<T>> {
  let handle: ScreenReaderHandle;
  try {
    handle = await current.handle;
  } catch {
    return 'failed';
  }
  let failed = false;
  let before: SqlValue | undefined;
  let value: T;
  try {
    before = version((await handle.execute('PRAGMA data_version')).rows);
  } catch {
    return 'failed';
  }
  try {
    value = await read(statementDatabase(handle, () => (failed = true)));
  } catch {
    // A projection error gets the writer's own answer, as before; only a
    // failed reader statement, open or close retires the reader.
    return failed ? 'failed' : 'writer';
  }
  if (failed) return 'failed';
  try {
    // `data_version` changes exactly when another connection committed in
    // between. Unchanged, every statement saw the same committed state; if a
    // commit (a save or a deletion) landed, the result is discarded.
    const after = version((await handle.execute('PRAGMA data_version')).rows);
    return after === before ? { value } : 'retry';
  } catch {
    return 'failed';
  }
}

/**
 * Reads one committed state for a screen on the shared read-only connection,
 * without waiting behind writer transactions. Falls back to `read(owner)` on
 * the writer, as before, when no reader is available, the owner is not
 * current, reads are suspended, the reader fails or keeps seeing commits.
 */
export async function readCommittedScreen<T>(
  owner: SqlDatabase,
  read: (database: SqlDatabase) => Promise<T>,
): Promise<T> {
  const from = source;
  const writer = from && settled(() => from.currentWriter());
  if (!from || !writer || suspended || !ownerIsCurrent(from, owner)) {
    observer?.('writer');
    return read(owner);
  }
  const current = acquire(writer, from);
  for (let i = 0; i < maxAttempts; i++) {
    if (suspended || reader !== current || !ownerIsCurrent(from, owner)) break;
    const run = attempt(current, read).catch(() => 'failed' as const);
    current.inFlight.add(run);
    const outcome = await run.finally(() => current.inFlight.delete(run));
    if (outcome === 'writer') break;
    if (outcome === 'failed') {
      // A busy, locked or unavailable reader is closed and reopened later;
      // this read gets the writer's own recovery.
      retire(current).catch(() => undefined);
      break;
    }
    if (outcome !== 'retry') {
      observer?.('reader');
      return outcome.value;
    }
  }
  observer?.('writer');
  return read(owner);
}
