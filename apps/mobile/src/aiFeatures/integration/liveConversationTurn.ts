import type { LiveTurn } from '../../providers/liveConversation';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { unusedMemoryFields } from '../../ragConversation/authoredReplyPreferenceSpan';

/** What an adapter that keeps a live conversation may know about this turn. */
export const liveConversationTurn = (
  observer: RagConversationObserver | undefined,
  question: string,
): LiveTurn => ({
  session: observer?.retentionSession,
  current: observer?.liveContextCurrent,
  unusedReplyFields: unusedMemoryFields(question),
});
