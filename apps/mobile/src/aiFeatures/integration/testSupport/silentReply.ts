/** Longer than every limit the app once had for a reply. */
export const SILENCE_MS = 600_000;
/** Before the first output, in the middle, or a reply that never comes. */
export type SilentPoint = 'first' | 'middle' | 'never';

let waiting = 0;
let answered = 0;
let stop = new AbortController();

/** The person's Stop for the runs of this test. */
export const stopControl = () => stop;

/** Let this many replies arrive before a model that is silent for ever. */
export function answerBeforeSilence(replies: number) {
  answered = replies;
}

/** Send nothing for ten minutes of virtual time when `chosen` is this point. */
export async function staySilent(
  chosen: SilentPoint | undefined,
  here: SilentPoint,
) {
  if (chosen === 'never' && here !== 'middle') {
    if (answered > 0) answered -= 1;
    else await new Promise<void>(() => {});
  }
  if (chosen !== here) return;
  waiting += 1;
  try {
    await new Promise<void>(resolve => {
      setTimeout(resolve, SILENCE_MS);
    });
  } finally {
    waiting -= 1;
  }
}

/** Virtual timers and clocks only. The scheduling of real work stays. */
export function useVirtualTime() {
  waiting = 0;
  answered = 0;
  stop = new AbortController();
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate'],
  });
}

/** Run `work` to its end. Time passes quickly only while a reply is silent, so
 * other short timers do not fire early. */
export async function throughSilence<T>(work: Promise<T>): Promise<T> {
  let settled = false;
  const done = () => {
    settled = true;
  };
  work.then(done, done);
  while (!settled) {
    await new Promise<void>(resolve => {
      setImmediate(resolve);
    });
    if (!settled) await jest.advanceTimersByTimeAsync(waiting ? 10_000 : 1);
  }
  return work;
}
