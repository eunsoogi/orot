import { ConversationMessageReceipt } from './ConversationMessageReceipt';
import { ConversationAnswerTimestamp } from './ConversationAnswerTimestamp';
import { conversationFixtureTimestampId } from './conversationMessageTimestamp';
import { answerDeletionTargetForMessage } from './answerDeletionTarget';
import type { DisplayMessage } from './conversationDisplayMessage';

/** Render the receipt or answer timestamp + deletion controls below a message bubble. */
export function ConversationTranscriptRowMeta({
  message,
  now,
  sessionId,
}: {
  readonly message: DisplayMessage;
  readonly now: number;
  readonly sessionId?: string | null;
}) {
  if (message.role === 'user') {
    return (
      <ConversationMessageReceipt
        testID={conversationFixtureTimestampId(
          'conversation-message-receipt',
          message.id,
        )}
        now={now}
        delivery={message.delivery}
        pending={message.deliveryPending}
        localChoicePending={message.localChoicePending}
      />
    );
  }
  return (
    <ConversationAnswerTimestamp
      testID={conversationFixtureTimestampId(
        'conversation-answer-timestamp',
        message.id,
      )}
      timestamp={message.answerCreatedAt}
      now={now}
      deleteTarget={answerDeletionTargetForMessage(message, sessionId)}
    />
  );
}
