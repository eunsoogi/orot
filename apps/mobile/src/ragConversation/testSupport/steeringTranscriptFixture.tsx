import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import type { DisplayMessage } from '../conversationDisplayMessage';

export const retained = {
  id: 'request',
  sessionId: 'session',
  createdAt: '2026-11-14T00:00:00.000Z',
  question: 'Synthetic question',
  answer: 'Synthetic answer continues',
  status: 'complete' as const,
  providerId: 'synthetic',
  modelId: 'synthetic',
  sources: [],
  citations: [],
};

export function rows(
  messages: readonly DisplayMessage[],
  instructions?: DisplayMessage['steeringInstructions'],
  pendingId?: number,
) {
  return (
    <ConversationTranscriptMessages
      messages={messages}
      pendingId={pendingId}
      instructions={instructions}
      onLayout={() => {}}
      replyFocus={undefined}
      messageProps={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
    />
  );
}
