/**
 * A screen reader statement holds SQLite's shared lock while it runs, and the
 * writer's COMMIT waits at most 120 ms for it (`localDatabaseCommitWaitSql`)
 * before it fails. Just before a commit the gate stops new reader statements
 * and interrupts the ones already handed to the reader, so the writer answers
 * those reads; an awaited COMMIT also waits until they released their lock.
 * The pinned driver's interrupt also stops a statement that was handed over
 * but has not started yet (`OrotStatementInterrupt.hpp`), which
 * sqlite3_interrupt alone does not. Writes that do not commit never wait for
 * a reader.
 */
type Running = { done: Promise<unknown>; interrupt(): void };

const running = new Set<Running>();
let closed = 0;
let reopened: Promise<void> = Promise.resolve();
let reopen: () => void = () => undefined;

function close() {
  if (closed++ === 0)
    reopened = new Promise<void>(resolve => {
      reopen = resolve;
    });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--closed === 0) reopen();
  };
}

/** Runs one reader statement once no commit is about to start. */
export async function screenReadStatement<T>(
  run: () => Promise<T>,
  interrupt: () => void,
): Promise<T> {
  while (closed > 0) await reopened;
  const done = run();
  const entry = { done, interrupt };
  running.add(entry);
  try {
    return await done;
  } finally {
    running.delete(entry);
  }
}

function interruptRunning() {
  for (const entry of running) {
    try {
      entry.interrupt();
    } catch {
      // A closing reader has no statement left to stop.
    }
  }
}

/** Before an awaited COMMIT: stops new reader statements, interrupts the ones
 * already handed to the reader (the writer answers those reads, as on
 * `main`) and reports them to wait for until they released their lock (none:
 * no wait, no extra turn). Interrupting keeps a long reader statement out of
 * the save's time. Call `reopen` after the COMMIT settled. */
export function pauseScreenReadsForCommit(): {
  reopen(): void;
  running?: Promise<unknown>;
} {
  const release = close();
  if (running.size === 0) return { reopen: release };
  interruptRunning();
  return {
    reopen: release,
    running: Promise.allSettled([...running].map(entry => entry.done)),
  };
}

/** An autocommit write commits when it ends, so it runs like a COMMIT. */
export function commitAfterScreenReads<T>(write: () => Promise<T>): Promise<T> {
  const gate = pauseScreenReadsForCommit();
  const done = gate.running ? gate.running.then(write) : write();
  return done.finally(gate.reopen);
}

/** Around a synchronous COMMIT, which cannot wait: reader statements already
 * handed to the reader, running or queued, are interrupted and answered by
 * the writer instead. */
export function aroundSynchronousCommit<T>(commit: () => T): T {
  const release = close();
  let result: T;
  try {
    interruptRunning();
    result = commit();
  } catch (error) {
    release();
    throw error;
  }
  if (
    result &&
    typeof (result as unknown as PromiseLike<unknown>).then === 'function'
  )
    Promise.resolve(result).then(release, release);
  else release();
  return result;
}

/** Test hook: how many reader statements are running now. */
export const runningScreenReadStatements = () => running.size;
