import type { ConversationSession } from './conversationSessionTypes';
import type { HealthSummaryResult } from './healthSummary';

/** Retry one card's own saved result and update only its originating message. */
export function healthSummaryRetry(input: {
  id: number;
  messageId: number;
  retry: () => Promise<HealthSummaryResult | null>;
  find: (id: number) => ConversationSession | undefined;
  update: (id: number, change: Partial<ConversationSession>) => void;
}) {
  let running = false;
  function findOwned() {
    const session = input.find(input.id);
    if (session?.quarantined) return;
    const message = session?.messages.find(
      item => item.id === input.messageId && item.retryHealthSummary === retry,
    );
    return session && message ? { session, message } : undefined;
  }
  async function retry() {
    if (running || !findOwned()) return null;
    running = true;
    try {
      const before = findOwned();
      if (before?.message.healthSummaryRetryFailed)
        input.update(input.id, {
          messages: before.session.messages.map(message =>
            message === before.message
              ? { ...message, healthSummaryRetryFailed: false }
              : message,
          ),
        });
      const result = await input.retry();
      const after = findOwned();
      if (result && after) {
        const status = result.analysis.savedSummary?.status;
        input.update(input.id, {
          messages: after.session.messages.map(message =>
            message === after.message
              ? {
                  ...message,
                  healthSummary: result,
                  healthSummaryRetryFailed:
                    status === 'failed' || status === 'source_unavailable',
                  ...(status === 'saved'
                    ? { retryHealthSummary: undefined }
                    : {}),
                }
              : message,
          ),
        });
      }
      return result;
    } finally {
      running = false;
    }
  }
  return retry;
}
