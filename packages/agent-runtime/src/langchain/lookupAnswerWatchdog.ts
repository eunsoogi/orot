import { lookupAnswerActivity } from './lookupAnswerActivity';
import {
  providerFailure,
  type LanguageModelExecutionOptions,
  type LanguageModelStreamEvent,
  type LookupAnswerWatchdog,
  type ProviderResult,
} from '@orot/model-runtime';

type StreamResult = ProviderResult<LanguageModelStreamEvent>;

/** After a return to the foreground, events queued while paused are read first. */
export const LOOKUP_ANSWER_RESUME_GRACE_MS = 1_000;
/** A timer this late means JavaScript was suspended without an app-state event. */
const SUSPENDED_TIMER_SLACK_MS = 5_000;

/** A limit that counts only active time. While inactive it keeps its remaining
 * time; on return it resumes with at least the grace period. */
function pausableLimit(expire: () => void) {
  const activity = lookupAnswerActivity();
  let remaining = 0;
  let startedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let paused = !activity.isActive();
  const halt = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    remaining = Math.max(0, remaining - (Date.now() - startedAt));
  };
  const run = () => {
    halt();
    if (paused) return;
    startedAt = Date.now();
    const planned = remaining;
    timer = setTimeout(() => {
      timer = undefined;
      // A suspended app fires its overdue timer on return, possibly before the
      // app-state event. Treat that as a return, not as silence.
      if (Date.now() - startedAt > planned + SUSPENDED_TIMER_SLACK_MS) {
        remaining = LOOKUP_ANSWER_RESUME_GRACE_MS;
        run();
      } else expire();
    }, planned);
  };
  const unsubscribe = activity.subscribe((active) => {
    if (!active) {
      halt();
      paused = true;
    } else if (paused) {
      paused = false;
      remaining = Math.max(remaining, LOOKUP_ANSWER_RESUME_GRACE_MS);
      run();
    }
  });
  return {
    arm(ms: number) {
      halt();
      remaining = ms;
      run();
    },
    dispose() {
      halt();
      unsubscribe();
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
  const clock = pausableLimit(() => settle('silent'));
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
