import type { SqlDatabase } from '@orot/storage';
import {
  awaitScreenReadsResumed,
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
type Source = {
  owner: object;
  ownerIsCurrent(): boolean;
  open: OpenReader;
  signal?: AbortSignal | undefined;
};

/** Answers running now, keyed by the turn signal, plus open handles to close. */
const answers = new Map<AbortSignal, Answer>();
const closing = new Set<Promise<void>>();
const inFlightTransient = new Set<Promise<void>>();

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

/** Close kept and in-flight transient connections before exclusive work;
 * waiting reads hold off until suspension ends instead of opening. */
closeWithScreenReader(async () => {
  for (const answer of answers.values()) retire(answer);
  await Promise.all([...closing, ...inFlightTransient]);
});

async function waitWhileSuspended(
  signals: readonly (AbortSignal | undefined)[],
  shouldStop: () => boolean,
  wake?: Promise<void>,
): Promise<void> {
  const active = signals.filter((s): s is AbortSignal => Boolean(s));
  while (screenReadsSuspended()) {
    if (active.some(s => s.aborted) || shouldStop()) return;
    let onAbort: (() => void) | undefined;
    const aborted = active.length
      ? new Promise<void>(resolve => {
          onAbort = () => resolve();
          active.forEach(s =>
            s.addEventListener('abort', onAbort!, { once: true }),
          );
        })
      : undefined;
    try {
      await Promise.race(
        [awaitScreenReadsResumed(), wake, aborted].filter(Boolean),
      );
    } finally {
      if (onAbort)
        active.forEach(s => s.removeEventListener('abort', onAbort!));
    }
  }
}

async function runTransient<T>(
  signal: AbortSignal | undefined,
  source: Source,
  read: (open: OpenReader) => Promise<T>,
): Promise<T> {
  await waitWhileSuspended(
    [signal, source.signal],
    () => !source.ownerIsCurrent(),
  );
  let finish = () => {};
  const running = new Promise<void>(resolve => (finish = resolve));
  try {
    return await read(() => {
      if (screenReadsSuspended())
        throw new Error('Overview reads are suspended.');
      inFlightTransient.add(running);
      return source.open();
    });
  } finally {
    finish();
    inFlightTransient.delete(running);
  }
}

/** Shares one read-only At a Glance connection across one answer until `end` or
 * abort; each read still runs in a fresh transaction so edits/deletes appear. */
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
 * Runs one read with the connection of its answer, serialized per answer.
 * Without a running answer it uses a transient connection. While exclusive
 * database work (`screenReadsSuspended`) runs, reads wait and never open a new
 * connection. `open` throws if the device locked before or during the wait.
 */
export function readForOverviewAnswer<T>(
  signal: AbortSignal | undefined,
  source: Source,
  read: (open: OpenReader) => Promise<T>,
): Promise<T> {
  const answer = signal && answers.get(signal);
  // Without a lock event, a kept connection could outlive a lock.
  const protection = answer && createNativeProtectedDataWitness();
  if (!signal || !answer || !protection)
    return runTransient(signal, source, read);
  let lost = false;
  let notifyLoss = () => {};
  const loss = new Promise<void>(resolve => (notifyLoss = resolve));
  const stopLoss = protection.subscribeToLoss(() => {
    lost = true;
    notifyLoss();
  });
  const run = async () => {
    const use: { held?: Held | undefined } = {};
    let finish = () => {};
    const running = new Promise<void>(resolve => (finish = resolve));
    try {
      for (;;) {
        await waitWhileSuspended(
          [signal, source.signal],
          () => lost || !source.ownerIsCurrent(),
          loss,
        );
        if (lost || screenReadsSuspended()) break;
        if (!(await protection.confirmAvailable())) lost = true;
        if (lost || !source.ownerIsCurrent() || !screenReadsSuspended()) break;
      }
      if (lost || (answer.held && answer.held.owner !== source.owner))
        retire(answer);
      return await read(() => {
        if (lost) throw new Error('Protected data is unavailable.');
        if (screenReadsSuspended())
          throw new Error('Overview reads are suspended.');
        if (answers.get(signal) !== answer) {
          inFlightTransient.add(running);
          return source.open();
        }
        use.held =
          answer.held ?? hold(answer, source.owner, source.open, protection);
        use.held.running = running;
        return lend(use.held);
      });
    } finally {
      stopLoss();
      finish();
      inFlightTransient.delete(running);
      if (use.held?.failed || !source.ownerIsCurrent()) retire(answer);
    }
  };
  const result = Promise.race([answer.last, answer.over]).then(run);
  answer.last = result.catch(() => undefined);
  return result;
}
