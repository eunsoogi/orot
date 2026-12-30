import type { ComponentProps } from 'react';
import { voiceCallDeletionTargetForCard } from './answerDeletionTarget';
import type { ConversationHistoryProps } from './ConversationHistoryProps';
import { ConversationVoiceEndMarker } from './ConversationVoiceEndMarker';
import type { VoiceEndMarkerCard } from './conversationVoiceEndPlacement';
import { ReplyMessageContainer } from './ReplyMessageContainer';

/** The end marker of one call, to which the source of a memory can lead. */
export function ConversationVoiceEndRow({
  card,
  focus,
  sessionId,
  onLayout,
}: {
  readonly card: VoiceEndMarkerCard;
  readonly focus: ConversationHistoryProps['replyFocus'];
  readonly sessionId: Parameters<typeof voiceCallDeletionTargetForCard>[1];
  readonly onLayout: ComponentProps<typeof ReplyMessageContainer>['onLayout'];
}) {
  return (
    <ReplyMessageContainer
      focused={card.id === focus?.messageId}
      onLayout={onLayout}
    >
      <ConversationVoiceEndMarker
        changesOf={card.id}
        task={card.task}
        readObserved={card.observedQuote}
        deleteTarget={voiceCallDeletionTargetForCard(card, sessionId)}
      />
    </ReplyMessageContainer>
  );
}
