import { hasConversationMemoryCommand } from '../manualHistory/conversationHistoryIntent';
import { withoutContinuedInPlace } from './continuedInPlace';
import type { RetainedConversationTask } from './conversationTaskState';
import type { DisplayMessage } from './ConversationMessage';
import type { RagConversationMessage } from './task';

/** Provider history carries user text but never untracked assistant prose. */
export function providerHistoryMessage({
  role,
  content,
}: RagConversationMessage): RagConversationMessage {
  return {
    role,
    content:
      role === 'assistant'
        ? '이전 AI 답변은 현재 출처를 다시 확인하기 전에는 사용할 수 없어요.'
        : content,
  };
}

/** Preserve user context while excluding assistant prose whose complete lineage is not retained. */
export function boundedProviderHistory(
  messages: readonly RagConversationMessage[],
): readonly RagConversationMessage[] {
  return messages.map(providerHistoryMessage);
}

/** Assistant prose lacks complete input lineage; retrieve it explicitly after its sources are checked. */
export function conversationHistoryPayload(
  messages: readonly DisplayMessage[],
  retryQuestion: string,
): RagConversationMessage[] {
  // The protected history already reads a continued turn at its own place.
  return withoutContinuedInPlace(messages)
    .filter(
      message =>
        !message.incomplete &&
        !message.historyUnavailable &&
        !message.localClarification &&
        !message.localFilePrompt &&
        !(
          message.failed &&
          message.role === 'user' &&
          message.content === retryQuestion
        ),
    )
    .filter(
      message =>
        message.role !== 'user' ||
        !hasConversationMemoryCommand(message.content),
    )
    .map(providerHistoryMessage);
}

/** Keep durable identities local so deleted turns cannot be reused from memory. */
export function retainedHistoryTurns(
  messages: readonly DisplayMessage[],
  retryQuestion: string,
) {
  const eligible = withoutContinuedInPlace(messages).filter(
    message =>
      !message.incomplete &&
      !message.historyUnavailable &&
      !message.unsavedAnswerMemory &&
      !message.localClarification &&
      !message.localFilePrompt &&
      !(
        message.failed &&
        message.role === 'user' &&
        message.content === retryQuestion
      ),
  );
  return eligible.flatMap((message, index) => {
    const answer = eligible[index + 1];
    return message.role === 'user' &&
      answer?.role === 'assistant' &&
      !answer.unsavedAnswerMemory &&
      answer.retainedTurnId
      ? [{ question: message.content, id: answer.retainedTurnId }]
      : [];
  });
}

/** Call-end markers whose saved captions belong to this conversation's history. */
export function savedCalls(cards: readonly RetainedConversationTask[] = []) {
  return cards.flatMap(card =>
    card.hasObservedVoiceCaptions ? [card.id] : [],
  );
}
