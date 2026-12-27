import { hasConversationFooter } from './conversationRecoveryDraft';
import { readSelectedVoiceQuote } from './readSelectedVoiceQuote';
import { visibleSavedHistoryDisplay } from './conversationSavedHistoryDisplay';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';

/** Keep initial restore and older-page recovery actions tied to the same session owner. */
export function conversationHistoryRecoveryProps(
  session: ConversationSession,
  store: Pick<
    ConversationSessions,
    'loadOlderHistory' | 'synchronizeModel' | 'retryRestore'
  > &
    Partial<
      Pick<
        ConversationSessions,
        | 'toolSourceSessionId'
        | 'getSnapshot'
        | 'readExplicitPriorVoiceContext'
        | 'subscribe'
      >
    >,
  active = true,
) {
  // Initial canonical lookup has no durable session yet. A send-time model
  // refresh on an already attached conversation is not history loading.
  const resolvingInitialHistory =
    session.modelSelectionPending &&
    store.toolSourceSessionId?.(session.id) === null &&
    !session.preparingSend;
  return {
    entryChoicesMayEnd:
      !session.pendingMessage && !hasConversationFooter(session),
    savedHistoryDisplay: visibleSavedHistoryDisplay(session, active),
    joinedHistory: session.joinedHistory,
    voiceEndCards: session.taskCards
      ?.filter(card => card.task.kind === 'voice_end')
      .map(card => {
        if (
          !active ||
          !card.hasObservedVoiceCaptions ||
          !store.readExplicitPriorVoiceContext
        )
          return card;
        return {
          ...card,
          observedQuote: (signal: AbortSignal) =>
            readSelectedVoiceQuote(store, {
              sessionId: session.id,
              marker: card.id,
              revision: card.revision,
              signal,
            }),
        };
      }),
    footerCardIds: session.taskCards
      ?.filter(card => card.task.kind === 'daily_report')
      .map(card => card.id),
    // Blocking/quarantine and send/save activity are not history restoration.
    restoringHistory: Boolean(
      active &&
      !session.quarantined &&
      (session.historyRetryPending ||
        (!session.restoreFailed &&
          !session.modelSelectionFailed &&
          (session.restoring || resolvingInitialHistory))),
    ),
    restoring:
      !active ||
      session.historyRetryPending ||
      session.restoring ||
      session.quarantined ||
      session.modelSelectionPending,
    historyHasMore: session.historyHasMore,
    historyLoading: session.historyLoading,
    historyLoadFailed: session.historyLoadFailed,
    onLoadOlderHistory: (signal?: AbortSignal) =>
      store.loadOlderHistory(session.id, signal),
    restoreFailed: Boolean(
      !session.historyRetryPending &&
      (session.restoreFailed || session.modelSelectionFailed),
    ),
    onRetryRestore: () => {
      // A held control must not target the previous active history after a switch.
      if (store.getSnapshot && store.getSnapshot().activeId !== session.id)
        return;
      if (session.modelSelectionFailed)
        store.synchronizeModel(true).catch(() => {});
      else store.retryRestore(session.id);
    },
  };
}
