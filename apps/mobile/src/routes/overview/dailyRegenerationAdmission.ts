import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { hasAdmittedConversationSelection } from '../../ragConversation/conversationSelectionReady';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  canSelectConversationChoice,
  overviewChoiceOptions,
} from '../../ragConversation/selectConversationChoice';

/** Saved Daily detail can still be read while creation is pending. A visible
 * regeneration action belongs to the exact selected, ready conversation and
 * model admission; a later check or reselection cannot reuse that press. */
export function dailyRegenerationAdmission(
  store: ConversationSessions,
  session: ConversationSession | undefined,
) {
  if (
    !hasAdmittedConversationSelection(session) ||
    !canSelectConversationChoice(store, session, overviewChoiceOptions)
  )
    return;
  const epoch = store.selectionEpoch(session.id);
  if (epoch === undefined) return;
  const revision = session.modelSelectionAdmissionRevision;
  return () => {
    const snapshot = store.getSnapshot();
    const current = snapshot.sessions.find(
      item => item.id === snapshot.activeId,
    );
    return (
      hasAdmittedConversationSelection(current) &&
      current.id === session.id &&
      store.selectionEpoch(session.id) === epoch &&
      current.modelSelectionAdmissionRevision === revision &&
      canSelectConversationChoice(store, current, overviewChoiceOptions)
    );
  };
}

export type DailyRegenerationPress = {
  readonly current: () => boolean;
  readonly settled: () => void;
};
