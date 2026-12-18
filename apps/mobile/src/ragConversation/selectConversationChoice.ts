import {
  conversationIntentRequests,
  type ConversationIntent,
} from '../aiFeatures/integration/conversationIntent';
import { conversationComposerDisabled } from './conversationComposerDisabled';
import type {
  ConversationSessions,
  ConversationSession,
} from './conversationSessions';
import { setConversationEntryForSession } from './useConversationEntryIntent';

type Choice = Extract<
  ConversationIntent,
  'possibilities' | 'visit-questions' | 'health-summary'
>;

/** Choice options for callers outside the conversation screen. */
export type ConversationChoiceOptions = Readonly<{
  /** At a Glance sends the choice as its own explicit request. That request
   * neither reads nor clears the composer, so an unsent text or photo draft
   * is kept and does not block it (#3150). */
  keepDrafts?: boolean;
  directOverviewPossibilityRequest?: true;
}>;

/** Every At a Glance report request is its own explicit turn (#3261). */
export const overviewChoiceOptions: ConversationChoiceOptions = {
  keepDrafts: true,
};

/** Pending input or an owned request must not silently acquire a different medical purpose. */
export function canSelectConversationChoice(
  store: ConversationSessions,
  session: ConversationSession,
  options: ConversationChoiceOptions = {},
) {
  return (
    !session.busy &&
    !session.preparingSend &&
    (options.keepDrafts || !session.draft) &&
    !conversationComposerDisabled(session, store.continuous) &&
    (options.keepDrafts || store.photoDrafts.get(session.id).status === 'empty')
  );
}

/** Explicit choice stays in the current session; the existing suggestion/prepare action owns consent. */
export function selectConversationChoice(
  store: ConversationSessions,
  intent: Choice,
  isCurrent: () => boolean,
  options?: ConversationChoiceOptions,
) {
  if (!isCurrent()) return false;
  const snapshot = store.getSnapshot();
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  if (!session || !canSelectConversationChoice(store, session, options))
    return false;
  setConversationEntryForSession(store, session.id, {
    intent,
    entryKey: `conversation-choice:${session.id}`,
    ...(intent === 'possibilities' && options?.directOverviewPossibilityRequest
      ? { directOverviewPossibilityRequest: true as const }
      : {}),
  });
  store.prepareEntry(session.id, conversationIntentRequests[intent]);
  return true;
}

/** Shared flow callbacks never create a route or a session for a conversation choice. */
export function conversationChoiceActions(
  store: ConversationSessions,
  isCurrent: () => boolean,
) {
  return {
    onOpenHealthSummary: () => {
      selectConversationChoice(store, 'health-summary', isCurrent);
    },
    onOpenVisitQuestions: () => {
      selectConversationChoice(store, 'visit-questions', isCurrent);
    },
    onOpenDiseaseHypotheses: () => {
      selectConversationChoice(store, 'possibilities', isCurrent);
    },
  };
}
