import { archivedConversationAnswerTarget } from '../ragConversation/archivedConversationAnswerTarget';
import { retainedHistoryTurns } from '../ragConversation/conversationHistoryPayload';
import type { RagConversationObserver } from '../ragConversation/conversationObserver';
import { captureGeneratedBookmarks } from '../ragConversation/semanticReportBookmarkSender';
import type { ConversationVoiceProps } from './conversationVoiceDependencies';

export type LiveConversation = Pick<
  ConversationVoiceProps,
  'store' | 'sessionId'
>;

/** The identity of the newest answer the open conversation stores. */
export function newestStoredAnswer(conversation: LiveConversation | undefined) {
  if (!conversation) return;
  const { store, sessionId } = conversation;
  const { sessions } = store.getSnapshot();
  return sessions
    .find(row => row.id === sessionId)
    ?.messages.filter(message => message.role === 'assistant')
    .at(-1)?.retainedTurnId;
}

/** Bind only what the open conversation displays now, while that session,
 * its saved lease and its display stay the same. Nothing here comes from a
 * tool argument, and an answer heard on the call is not stored here. */
export function liveGeneratedTargets(
  conversation: LiveConversation,
  observer: RagConversationObserver,
  signal: AbortSignal,
  ownsTurn: () => boolean,
) {
  const { store, sessionId } = conversation;
  const find = () => {
    const snapshot = store.getSnapshot();
    if (snapshot.activeId === sessionId)
      return snapshot.sessions.find(row => row.id === sessionId);
  };
  const session = find();
  const lease = () => store.savedReportLease(sessionId);
  const expected = observer.retentionSession;
  const current = () => {
    const latest = find();
    const active = lease();
    return Boolean(
      ownsTurn() &&
      !signal.aborted &&
      expected &&
      active?.id === expected.id &&
      active.version === expected.version &&
      latest &&
      latest.messages === session?.messages &&
      latest.currentDisplayMessages === session?.currentDisplayMessages &&
      latest.savedHistoryDisplay === session?.savedHistoryDisplay &&
      !latest.busy &&
      !latest.preparingSend &&
      !latest.modelSelectionPending &&
      !latest.modelSelectionFailed &&
      !latest.quarantined &&
      !latest.restoring &&
      !latest.restoreFailed &&
      !latest.leaseRefreshRequired &&
      store.photoDrafts.get(sessionId).status === 'empty',
    );
  };
  const empty = {
    ...observer,
    reportBookmark: undefined,
    possibilityBookmark: undefined,
    visitQuestionsBookmark: undefined,
    archivedAnswerMemoryTarget: null,
    retainedHistory: undefined,
  };
  if (!session || !current() || !observer.retentionRequestId)
    return { observer: empty, close() {} };

  const retainedHistory = retainedHistoryTurns(session.messages, '');
  const archived = archivedConversationAnswerTarget({
    session,
    find,
    lease,
    current,
    priorRetainedAnswerId: retainedHistory.at(-1)?.id,
  });
  // The save confirmation of the call decides what an app switch means.
  const capture = captureGeneratedBookmarks(store, sessionId, current, true);
  try {
    const bound = capture?.bind(empty, signal) ?? empty;
    return {
      observer: {
        ...bound,
        liveSaveCurrent: current,
        retainedHistory,
        archivedAnswerMemoryTarget:
          bound.reportBookmark ||
          bound.possibilityBookmark ||
          bound.visitQuestionsBookmark
            ? null
            : archived,
      },
      close: () => capture?.close(),
    };
  } catch (error) {
    capture?.close();
    throw error;
  }
}
