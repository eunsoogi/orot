import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

/** #3260: the model selection finished without attaching a conversation (no
 * model chosen yet), so no saved-report lease is coming and a card's own
 * result is final. Before the first selection runs, no lease is no outcome. */
export function selectionSettledWithoutLease(
  session:
    | Pick<
        ConversationSession,
        'modelSelectionFailed' | 'modelSelectionPending' | 'restoring'
      >
    | undefined,
  lease: unknown,
) {
  return (
    !lease &&
    session?.modelSelectionFailed === true &&
    !session.modelSelectionPending &&
    !session.restoring
  );
}
