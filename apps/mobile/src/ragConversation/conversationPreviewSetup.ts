import { createConversationRequestPreview } from './conversationRequestPreview';
import type { createConversationTurnRetention } from './conversationTurnRetention';
import { getRagConversationCopy } from './copy';
import { requestError } from './conversationError';
import type {
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';

/** Preview storage errors are reported without exposing unvalidated response text. */
export function conversationPreviewSetup(input: {
  readonly id: number;
  readonly retained?: ReturnType<typeof createConversationTurnRetention>;
  readonly current: () => boolean;
  readonly find: (id: number) => ConversationSession;
  readonly update: (id: number, value: Partial<ConversationSession>) => void;
  readonly request: PendingTurn;
}) {
  if (!input.retained) return undefined;
  return createConversationRequestPreview({
    turn: input.retained,
    current: input.current,
    reportFailure: () => {
      if (!input.find(input.id)?.error)
        input.update(
          input.id,
          requestError(
            getRagConversationCopy().previewSaveFailed,
            'activity',
            input.request,
          ),
        );
    },
  });
}

export function bindConversationPreview(
  find: Parameters<typeof conversationPreviewSetup>[0]['find'],
  update: Parameters<typeof conversationPreviewSetup>[0]['update'],
) {
  return (
    id: number,
    retained: Parameters<typeof conversationPreviewSetup>[0]['retained'],
    current: () => boolean,
    request: PendingTurn,
  ) =>
    conversationPreviewSetup({ id, retained, current, find, update, request });
}
