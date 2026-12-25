import type { RagConversationObserver } from './conversationObserver';
import type { PendingTurn } from './conversationSessionTypes';

/** Holds a request open while an approved save of it is written, for a sent and
 * a continued turn. */
export const approvedSaveOf =
  (
    execution: Pick<RagConversationObserver, 'onApprovedSave'>,
    request: PendingTurn,
    controller: AbortController,
  ): NonNullable<RagConversationObserver['onApprovedSave']> =>
  () => {
    const host = execution.onApprovedSave?.();
    request.saving = true;
    return {
      release: () => host?.release(),
      renew: () =>
        host ? host.renew() : Promise.resolve(!controller.signal.aborted),
      markCommitted() {
        // The entry is stored, the reply is not yet. Only a stop from here on
        // must still let the request say what was saved.
        const keep = () => {
          request.committed = true;
        };
        if (controller.signal.aborted) keep();
        else controller.signal.addEventListener('abort', keep, { once: true });
      },
      finish() {
        request.saving = false;
      },
    };
  };
