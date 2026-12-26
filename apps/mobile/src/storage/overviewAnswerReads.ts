import type { SqlDatabase } from '@orot/storage';
import {
  closeWithScreenReader,
  screenReadsSuspended,
} from './committedScreenRead';
import { createNativeProtectedDataWitness } from './nativeProtectedData';

type Reader = SqlDatabase & { close(): void | Promise<void> };
type OpenReader = () => Reader;
type Held = {
  readonly owner: object;
  readonly reader: Reader;
  readonly stopLoss: () => void;
  /** The read that uses the connection now; closing waits for its end. */
  running?: Promise<unknown>;
  failed: boolean;
};
type Answer = {
  held?: Held | undefined;
  last: Promise<unknown>;
  /** Settles when the answer ends or is stopped: nothing waits for it then. */
  readonly over: Promise<void>;
};
type Protection = NonNullable<
  ReturnType<typeof createNativeProtectedDataWitness>
>;

/** Answers that run now, by the signal that every source of a turn gets. */
const answers = new Map<AbortSignal, Answer>();
const closing = new Set<Promise<void>>();

function retire(answer: Answer) {
  const { held } = answer;
  if (!held) return;
  answer.held = undefined;
  held.stopLoss();
  const closed = Promise.allSettled([held.running]).then(() =>
    held.reader.close(),
  );
  closing.add(closed);
  const settled = () => closing.delete(closed);
  closed.then(settled, settled);
}

/** Data clear, restore, backup and a retired writer close these connections
 * together with the shared screen reader, after their running reads. */
closeWithScreenReader(async () => {
  const reads = [...answers.values()].map(answer => {
    retire(answer);
    // The reads that already wait would open the file in the meantime.
    return answer.last;
  });
  await Promise.all([...closing, ...reads]);
});

/**
 * Lets the At a Glance reads of one answer share one read-only connection until
 * the returned function runs or the answer is stopped. Only the connection is
 * shared: every read still begins its own transaction, so it sees each deletion
 * and edit that was committed before it. A read after the end opens and closes
 * its own connection.
 */
export function beginOverviewAnswerReads(signal: AbortSignal): () => void {
  if (signal.aborted) return () => {};
  let finish = () => {};
  const over = new Promise<void>(resolve => (finish = resolve));
  const answer: Answer = { last: Promise.resolve(), over };
  answers.set(signal, answer);
  const end = () => {
    finish();
    signal.removeEventListener('abort', end);
    if (answers.get(signal) === answer) answers.delete(signal);
    retire(answer);
  };
  signal.addEventListener('abort', end, { once: true });
  return end;
}

function hold(
  answer: Answer,
  owner: object,
  open: OpenReader,
  protection: Protection,
) {
  const stopLoss = protection.subscribeToLoss(() => retire(answer));
  try {
    return (answer.held = { owner, reader: open(), stopLoss, failed: false });
  } catch (error) {
    stopLoss();
    throw error;
  }
}

/** The held connection for one read. Its close only returns it. A failed
 * statement or transaction marks it; a read that stops itself, for example
 * because its request was cancelled, has rolled back and leaves it usable. */
function lend(held: Held): Reader {
  const statement =
    (execute: SqlDatabase['execute']): SqlDatabase['execute'] =>
    async (sql, bindings) => {
      try {
        return await execute(sql, bindings);
      } catch (error) {
        held.failed = true;
        throw error;
      }
    };
  return {
    execute: statement((sql, bindings) => held.reader.execute(sql, bindings)),
    async transaction(work) {
      let stopped: { error: unknown } | undefined;
      try {
        await held.reader.transaction(async tx => {
          try {
            await work({
              ...tx,
              execute: statement((sql, bindings) => tx.execute(sql, bindings)),
            });
          } catch (error) {
            stopped = { error };
            throw error;
          }
        });
      } catch (error) {
        if (stopped?.error !== error) held.failed = true;
        throw error;
      }
    },
    close() {},
  };
}

/**
 * Runs one read with the connection of its answer. Without a running answer,
 * and while data is cleared, restored or backed up, `read` gets `open` itself
 * and closes what it opened. The reads of one answer run one after another.
 * Its caller checked the device before this read waited for its turn, so that
 * check may be outdated: `open` throws when the device is locked now, and when
 * it was locked meanwhile, which has ended the epoch the caller checked.
 */
export function readForOverviewAnswer<T>(
  signal: AbortSignal | undefined,
  source: { owner: object; ownerIsCurrent(): boolean; open: OpenReader },
  read: (open: OpenReader) => Promise<T>,
): Promise<T> {
  const answer = signal && answers.get(signal);
  // Without a lock event, a kept connection could outlive a lock.
  const protection = answer && createNativeProtectedDataWitness();
  if (!signal || !answer || !protection) return read(source.open);
  let lost = false;
  const stopLoss = protection.subscribeToLoss(() => (lost = true));
  const run = async () => {
    const use: { held?: Held | undefined } = {};
    let finish = () => {};
    const running = new Promise<void>(resolve => (finish = resolve));
    try {
      if (!(await protection.confirmAvailable())) lost = true;
      if (lost || (answer.held && answer.held.owner !== source.owner))
        retire(answer);
      return await read(() => {
        if (lost) throw new Error('Protected data is unavailable.');
        // The answer may have ended, or a clear begun, while this read waited.
        if (answers.get(signal) !== answer || screenReadsSuspended())
          return source.open();
        use.held =
          answer.held ?? hold(answer, source.owner, source.open, protection);
        use.held.running = running;
        return lend(use.held);
      });
    } finally {
      stopLoss();
      finish();
      // A failed connection, or one of a replaced database, is not used again.
      if (use.held?.failed || !source.ownerIsCurrent()) retire(answer);
    }
  };
  const result = Promise.race([answer.last, answer.over]).then(run);
  answer.last = result.catch(() => undefined);
  return result;
}
