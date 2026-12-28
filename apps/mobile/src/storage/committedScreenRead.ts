import type { SqlDatabase } from '@orot/storage';
import { attempt, settled, type ScreenReaderHandle } from './screenReadAttempt';

export { type ScreenReaderHandle } from './screenReadAttempt';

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
let resumed: { promise: Promise<void>; resolve: () => void } | undefined;
let observer: ((served: 'reader' | 'writer') => void) | undefined;
/** Test and diagnostics hook: which connection answered each screen read. */
export function observeScreenReads(
  listener?: (served: 'reader' | 'writer') => void,
) {
  observer = listener;
}
const maxAttempts = 3;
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

const companions = new Set<() => Promise<void>>();
/** Adds another kept read-only connection to every close of this one. `close`
 * follows the same rules as `closeScreenReader`. */
export function closeWithScreenReader(close: () => Promise<void>) {
  companions.add(close);
}

/** Closes the reader after its running reads end, including a reader that is
 * already closing; a close without a native receipt rejects. A later read
 * reopens it. */
export async function closeScreenReader() {
  if (reader) retire(reader).catch(() => undefined);
  const pending = [...closing, ...[...companions].map(close => close())];
  await Promise.all(pending);
}

/** True while no kept connection may be opened. */
export const screenReadsSuspended = () => suspended > 0;

/** Resolves once no exclusive database work holds screen reads suspended. */
export const awaitScreenReadsResumed = (): Promise<void> =>
  resumed?.promise ?? Promise.resolve();

/**
 * Data clear, restore, backup and database close run `work` with the reader
 * closed. Until `work` settles no reader opens, so no read reaches the old
 * file; screen reads run on the writer exactly as before #4065.
 */
export async function suspendScreenReads<T>(work: () => Promise<T>) {
  if (suspended++ === 0) {
    let resolve = () => {};
    const promise = new Promise<void>(done => (resolve = done));
    resumed = { promise, resolve };
  }
  try {
    await closeScreenReader();
    return await work();
  } finally {
    if (--suspended === 0) {
      const done = resumed;
      resumed = undefined;
      done?.resolve();
    }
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

const ownerIsCurrent = (from: ScreenReadSource, owner: SqlDatabase) =>
  settled(() => from.isCurrentOwner(owner)) === true;

/**
 * Reads one committed state for a screen on the shared read-only connection,
 * without waiting behind writer transactions. Falls back to `read(owner)` on
 * the writer, as before, when no reader is available, the owner is not
 * current, reads are suspended, the reader fails or keeps seeing commits.
 * `statements: 'one'` marks a read of one SQL statement; if it issues more,
 * it is read again with version checks.
 */
export async function readCommittedScreen<T>(
  owner: SqlDatabase,
  read: (database: SqlDatabase) => Promise<T>,
  statements: 'one' | 'many' = 'many',
): Promise<T> {
  const from = source;
  const writer = from && settled(() => from.currentWriter());
  if (!from || !writer || suspended || !ownerIsCurrent(from, owner)) {
    observer?.('writer');
    return read(owner);
  }
  const current = acquire(writer, from);
  let single = statements === 'one';
  for (let i = 0; i < maxAttempts; i++) {
    if (suspended || reader !== current || !ownerIsCurrent(from, owner)) break;
    const run = attempt(current.handle, read, single).catch(
      () => 'failed' as const,
    );
    current.inFlight.add(run);
    const outcome = await run.finally(() => current.inFlight.delete(run));
    if (outcome === 'writer') break;
    if (outcome === 'multi') {
      // The read was not one statement: read it again with version checks.
      single = false;
      continue;
    }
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
