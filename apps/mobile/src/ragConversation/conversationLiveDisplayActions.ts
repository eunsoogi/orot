import type { ConversationSession } from './conversationSessionTypes';

import {
  canPaintOverviewDirectPhoto,
  latestOverviewDisplayMessage,
  showsOverviewInterruption,
} from './overviewLiveConversationTurn';
import { sessionError } from './conversationError';
import { conversationSessionErrorState } from './conversationSessionErrorState';

export function conversationLiveDisplayActions(
  activeId: () => number | false,
  find: (id: number) => ConversationSession,
  update: (id: number, change: Partial<ConversationSession>) => void,
  clearReturnedInput?: (id: number) => void,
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
  const dismissError = (id: number) => {
    if (!ownsActiveSession(id)) return;
    const session = find(id);
    if (session.busy) return;
    if (session.error.trim())
      return update(
        id,
        session.errorSurface === 'acceptedPhotoFailure'
          ? { errorSurface: 'acceptedPhotoNotice' }
          : { error: '' },
      );
    const latest = latestOverviewDisplayMessage(session);
    if (
      showsOverviewInterruption(latest) &&
      session.dismissedOverviewPlainFinalId !== latest.id
    )
      update(id, { dismissedOverviewPlainFinalId: latest.id });
  };
  const setDraft = (id: number, draft: string) => {
    if (!draft) clearReturnedInput?.(id);
    update(id, conversationSessionErrorState.editDraft(find(id), draft));
  };
  // Restore an untouched prompt without dismissing the send failure notice.
  const restoreDraft = (id: number, draft: string) => {
    update(id, conversationSessionErrorState.editDraft(find(id), draft, true));
  };
  return {
    ownsActiveSession,
    dismissOverviewPlainFinal,
    dismissError,
    setDraft,
    restoreDraft,
    setEntryPrompt: (id: number, entryPrompt?: string) =>
      update(id, { entryPrompt }),
    setError: (id: number, error: string) =>
      update(id, error ? sessionError(error) : { error }),
  };
}
