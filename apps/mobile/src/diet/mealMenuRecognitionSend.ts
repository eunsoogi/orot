import type { ConversationPhotoReply } from '../aiFeatures/integration/conversationModelPhotoInput';

/** Resolves when the photo send ends or the attempt is aborted, whichever comes first. */
export function sendUntilAborted(
  send: () => Promise<ConversationPhotoReply>,
  signal: AbortSignal,
): Promise<ConversationPhotoReply> {
  return new Promise(resolve => {
    const abort = () => resolve({ status: 'cancelled' });
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    send()
      .catch((): ConversationPhotoReply => ({
        status: 'failed',
        reason: 'unavailable',
      }))
      .then(resolve, abort)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}
