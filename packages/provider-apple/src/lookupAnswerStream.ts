import type { AppleCancellationSignal, AppleNativeStreamPacket } from './types';
import { abortError } from './helpers';

/** Only for local replies with already checked evidence. The terminal response
 * is authoritative. Speculative snapshots drive progress, never presentation. */
export async function* lookupAnswerStream(
  source: AsyncIterable<AppleNativeStreamPacket>,
  cancel: () => void,
  signal?: AppleCancellationSignal,
): AsyncIterable<AppleNativeStreamPacket> {
  const iterator = source[Symbol.asyncIterator]();
  let previous = '';
  let interrupted!: (code: 'stopped' | 'silent') => void;
  const interrupt = new Promise<'stopped' | 'silent'>((resolve) => {
    interrupted = resolve;
  });
  const stop = () => interrupted('stopped');
  const expired = () => interrupted('silent');
  // Allow the model to load. Once text arrives only a new nonempty snapshot
  // extends the interval, even if the SDK sends identical snapshots meanwhile.
  // Successful host requests took up to 119.6s to start with a cold or queued model.
  let timer = setTimeout(expired, 150_000);
  signal?.addEventListener('abort', stop);
  try {
    while (!signal?.aborted) {
      const result = await Promise.race([iterator.next(), interrupt]);
      if (signal?.aborted || result === 'stopped') throw abortError();
      if (result === 'silent') {
        cancel();
        yield { type: 'error', code: 'LOOKUP_ANSWER_STALLED', message: 'The answer stalled.' };
        return;
      }
      if (result.done) return;
      const packet = result.value;
      if (packet.type !== 'snapshot') {
        yield packet;
        return;
      }
      if (packet.text.length && packet.text !== previous) {
        previous = packet.text;
        clearTimeout(timer);
        timer = setTimeout(expired, 20_000);
      }
    }
    throw abortError();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    // An unresponsive producer may never settle its outstanding next().
    // Its request has a unique id. Never let a late reply enter the next attempt.
    try {
      iterator.return?.().catch(() => undefined);
    } catch {
      // Best effort after cancellation, which already owns the terminal result.
    }
  }
}
