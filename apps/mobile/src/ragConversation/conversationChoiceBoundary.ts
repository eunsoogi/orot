import type { ComponentProps } from 'react';
import type { ConversationTranscriptMessages } from './ConversationTranscriptMessages';
import { startsLiveTurns } from './joinedHistoryTranscript';

type Transcript = ComponentProps<typeof ConversationTranscriptMessages>;

/** What stands right above the entry choices. `restored`: earlier turns end
 * there. `marked`: the divider of a new session is drawn there and already is
 * the line between them. */
export type ChoiceBoundary = 'restored' | 'marked' | undefined;

export function choiceBoundary({
  messages,
  availableMessages,
  voiceEndCards,
}: Pick<
  Transcript,
  'messages' | 'availableMessages' | 'voiceEndCards'
>): ChoiceBoundary {
  if (messages.some(startsLiveTurns)) return 'marked';
  return (availableMessages ?? messages)[0]?.restoredHistory ||
    voiceEndCards?.some(card => card.liveAfterMessageId === undefined)
    ? 'restored'
    : undefined;
}
