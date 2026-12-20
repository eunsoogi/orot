import {
  providerFailure,
  type LanguageModelExecutionOptions,
  type LanguageModelStreamEvent,
  type LookupAnswerWatchdog,
  type ProviderResult,
} from '@orot/model-runtime';

type StreamResult = ProviderResult<LanguageModelStreamEvent>;

/** The limit is counted in steps of at most this length. */
export const LOOKUP_ANSWER_STEP_MS = 1_000;
/** A step this much later than planned means the app could not run, for example
 * while suspended in the background or on a locked device. */
const LATE_STEP_MS = 1_000;

/** A limit that counts only time in which the app could run. Each step adds the
 * time that actually passed; a step that wakes far later than planned adds only
 * its planned share, and it never expires the limit itself: the next step gives
 * events that queued while the app was stopped a chance to arrive first. While
 * the app keeps running, the limit ends exactly on time. */
function runningTimeLimit(expire: () => void) {
  let limit = 0;
  let counted = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const step = () => {
    const planned = Math.min(LOOKUP_ANSWER_STEP_MS, limit - counted);
    const startedAt = Date.now();
    timer = setTimeout(() => {
      const passed = Date.now() - startedAt;
      const late = passed > planned + LATE_STEP_MS;
      counted += late ? planned : passed;
      if (counted < limit) step();
      else if (passed <= planned) expire();
      // Even a slightly overdue deadline can run before buffered stream events.
      // Yield one turn, without adding a grace interval. Progress or disposal
      // cancels this pending expiry through the same timer handle.
      else timer = setTimeout(expire, 0);
    }, planned);
  };
  return {
    arm(ms: number) {
      if (timer !== undefined) clearTimeout(timer);
      limit = ms;
      counted = 0;
      step();
    },
    dispose() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

/** Opens one provider stream with its own signal and progress callback. */
export type WatchedStreamOpener = (
  signal: AbortSignal,
  onProgress: NonNullable<LanguageModelExecutionOptions['onProgress']>,
) => AsyncIterable<StreamResult>;

/** Stops one reply after a completed lookup when no progress arrives in time.
 * The adapter cancels its request on the call signal. A pending `next()` of an
 * unresponsive producer may never settle, so this never waits for it: a late
 * event is not read, and the caller gets only the closed `response_stalled`. */
export async function* watchLookupAnswerStream(
  open: WatchedStreamOpener,
  limits: LookupAnswerWatchdog,
  signal?: AbortSignal,
): AsyncGenerator<StreamResult> {
  const call = new AbortController();
  let settle!: (reason: 'stopped' | 'silent') => void;
  const interrupt = new Promise<'stopped' | 'silent'>((resolve) => {
    settle = resolve;
  });
  const stop = () => settle('stopped');
  const clock = runningTimeLimit(() => settle('silent'));
  let progressed = false;
  const progress = () => {
    if (call.signal.aborted) return;
    progressed = true;
    clock.arm(limits.progressGapMs);
  };
  let snapshot = '';
  clock.arm(limits.firstProgressMs);
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });
  let iterator: AsyncIterator<StreamResult> | undefined;
  let finished = false;
  try {
    iterator = open(call.signal, progress)[Symbol.asyncIterator]();
    while (true) {
      const next = await Promise.race([iterator.next(), interrupt]);
      // The caller's own abort handling reports Stop; emit nothing more.
      if (next === 'stopped') return;
      if (next === 'silent') {
        yield providerFailure({
          code: 'response_stalled',
          message: progressed ? 'The answer stopped.' : 'The answer did not start.',
          retryable: false,
        });
        return;
      }
      if (next.done) {
        finished = true;
        return;
      }
      const result = next.value;
      if (!result.ok || result.value.type === 'completed') finished = true;
      else if (result.value.type === 'tool_call') progress();
      else if (result.value.type === 'text_delta' && result.value.text) progress();
      else if (result.value.type === 'text_snapshot') {
        // Identical or empty snapshots are not new output.
        if (result.value.text && result.value.text !== snapshot) progress();
        snapshot = result.value.text;
      }
      yield result;
      if (finished) return;
    }
  } finally {
    clock.dispose();
    signal?.removeEventListener('abort', stop);
    // Cancel an unfinished request first. Then release the iterator without waiting,
    // so a finished adapter runs its own cleanup (listeners, retained tool calls).
    if (!finished) call.abort();
    try {
      iterator?.return?.()?.catch(() => undefined);
    } catch {
      // Best effort after the terminal result has been decided.
    }
  }
}
