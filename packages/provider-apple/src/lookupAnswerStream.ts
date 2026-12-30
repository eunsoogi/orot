import type { AppleCancellationSignal, AppleNativeStreamPacket } from './types';
import { abortError } from './helpers';

/** The answer after a record lookup. The terminal response is authoritative, so
 * speculative snapshots stay private. Nothing here measures time: only the model,
 * a native error or Stop ends the answer. The provider's own listener already
 * cancels the native request on Stop. */
export async function* lookupAnswerStream(
  source: AsyncIterable<AppleNativeStreamPacket>,
  signal?: AppleCancellationSignal,
  /** The runtime may inspect private structured snapshots of a conversation reply. */
  conversationReply = false,
): AsyncIterable<AppleNativeStreamPacket> {
  const iterator = source[Symbol.asyncIterator]();
  let stop!: () => void;
  const stopped = new Promise<'stopped'>((resolve) => {
    stop = () => resolve('stopped');
  });
  signal?.addEventListener('abort', stop);
  try {
    while (!signal?.aborted) {
      const result = await Promise.race([iterator.next(), stopped]);
      if (signal?.aborted || result === 'stopped') throw abortError();
      if (result.done) return;
      if (conversationReply || result.value.type !== 'snapshot') yield result.value;
      if (result.value.type !== 'snapshot') return;
    }
    throw abortError();
  } finally {
    signal?.removeEventListener('abort', stop);
    // An unresponsive producer may never settle its outstanding next().
    // Never let its late reply enter another request.
    try {
      iterator.return?.().catch(() => undefined);
    } catch {
      // Best effort after cancellation, which already owns the terminal result.
    }
  }
}
