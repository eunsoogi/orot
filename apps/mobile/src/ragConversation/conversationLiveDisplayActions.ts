import type { ConversationSession } from './conversationSessionTypes';

import {
  canPaintOverviewDirectPhoto,
  latestOverviewDisplayMessage,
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
    if (
      session.busy ||
      (!session.error.trim() && !session.overviewVisitFailure)
    )
      return;
    update(id, {
      ...(session.error.trim() ? { error: '' } : {}),
      ...(session.overviewVisitFailure &&
      !session.overviewVisitFailure.bubbleDismissed
        ? {
            overviewVisitFailure: {
              ...session.overviewVisitFailure,
              bubbleDismissed: true,
            },
          }
        : {}),
    });
  };
  const setDraft = (id: number, draft: string) => {
    if (!draft) clearReturnedInput?.(id);
    update(id, conversationSessionErrorState.editDraft(find(id), draft));
  };
  return {
    ownsActiveSession,
    dismissOverviewPlainFinal,
    dismissError,
    setDraft,
    setEntryPrompt: (id: number, entryPrompt?: string) =>
      update(id, { entryPrompt }),
    setError: (id: number, error: string) =>
      update(id, error ? sessionError(error) : { error }),
    setOverviewVisitFailure: (
      id: number,
      overviewVisitFailure: ConversationSession['overviewVisitFailure'],
    ) => {
      if (overviewVisitFailure) {
        update(id, {
          overviewVisitFailure,
          dismissedOverviewInterruptionId: undefined,
        });
        return;
      }
      const session = find(id);
      const prev = session?.overviewVisitFailure;
      const latest = session
        ? latestOverviewDisplayMessage(session)
        : undefined;
      const clearUnderlyingError =
        session?.errorIntent === 'visit-questions' &&
        session.errorKind === 'generation';
      const suppressInterruption =
        prev &&
        latest?.role === 'assistant' &&
        latest.incomplete &&
        Boolean(latest.interruptionReason) &&
        (prev.latestMessageId === undefined ||
          latest.id === prev.latestMessageId);
      update(id, {
        overviewVisitFailure: undefined,
        ...(clearUnderlyingError ? { error: '' } : {}),
        ...(suppressInterruption && latest
          ? { dismissedOverviewInterruptionId: latest.id }
          : {}),
      });
    },
  };
}
