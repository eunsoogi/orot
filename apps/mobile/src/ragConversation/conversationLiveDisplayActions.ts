import type { ConversationSession } from './conversationSessionTypes';

import {
  canPaintOverviewDirectPhoto,
  latestOverviewDisplayMessage,
} from './overviewLiveConversationTurn';
import { conversationSessionErrorState } from './conversationSessionErrorState';

export function conversationLiveDisplayActions(
  activeId: () => number | false,
  find: (id: number) => ConversationSession,
  update: (id: number, change: Partial<ConversationSession>) => void,
) {
  const ownsActiveSession = (id: number) => activeId() === id;
  const dismissOverviewPlainFinal = (id: number, messageId: number) => {
    if (!ownsActiveSession(id)) return;
    const session = find(id);
    const latest = latestOverviewDisplayMessage(session);
    if (
      session.busy ||
      session.error.trim() ||
      session.dismissedOverviewPlainFinalId === messageId ||
      latest?.role !== 'assistant' ||
      latest.id !== messageId ||
      !latest.overviewPlainFinal ||
      (latest.directPhotoReply && !canPaintOverviewDirectPhoto(session))
    )
      return;
    update(id, { dismissedOverviewPlainFinalId: messageId });
  };
  const setDraft = (id: number, draft: string) =>
    update(id, conversationSessionErrorState.editDraft(find(id), draft));
  return { ownsActiveSession, dismissOverviewPlainFinal, setDraft };
}
