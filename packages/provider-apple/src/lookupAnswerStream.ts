import { replyTextProgress } from '@orot/model-runtime';
import type { AppleGenerationOptions, AppleNativeStreamPacket } from './types';
import { abortError } from './helpers';

/** Only for replies under the shared progress limits. The terminal response is
 * authoritative. Speculative snapshots report progress. They stay private for a
 * lookup answer, and `reveal` passes them on for any other reply.
 * The shared runtime owns the time limits and aborts the call signal. A run
 * signal abort is Stop, which the provider's own listener already cancels. */
export async function* lookupAnswerStream(
  source: AsyncIterable<AppleNativeStreamPacket>,
  cancel: () => void,
  { signal, callSignal, onProgress }: AppleGenerationOptions,
  reveal = false,
): AsyncIterable<AppleNativeStreamPacket> {
  const iterator = source[Symbol.asyncIterator]();
  const text = replyTextProgress();
  let stop!: () => void;
  const stopped = new Promise<'stopped'>((resolve) => {
    stop = () => resolve('stopped');
  });
  // The limit ends only this request: cancel it natively, then stop waiting.
  const expire = () => {
    cancel();
    stop();
  };
  const ended = () => signal?.aborted || callSignal?.aborted;
  signal?.addEventListener('abort', stop);
  callSignal?.addEventListener('abort', expire);
  try {
    while (!ended()) {
      const result = await Promise.race([iterator.next(), stopped]);
      if (ended() || result === 'stopped') throw abortError();
      if (result.done) return;
      const packet = result.value;
      if (packet.type !== 'snapshot') {
        yield packet;
        return;
      }
      // The SDK can repeat a snapshot, and a model can repeat itself. Neither is progress.
      if (text.snapshot(packet.text)) {
        try {
          onProgress?.('text');
        } catch {
          // Progress observation cannot fail the reply.
        }
      }
      if (reveal) yield packet;
    }
    throw abortError();
  } finally {
    signal?.removeEventListener('abort', stop);
    callSignal?.removeEventListener('abort', expire);
    // An unresponsive producer may never settle its outstanding next().
    // Its request has a unique id. Never let a late reply enter the next attempt.
    try {
      iterator.return?.().catch(() => undefined);
    } catch {
      // Best effort after cancellation, which already owns the terminal result.
    }
  }
}
