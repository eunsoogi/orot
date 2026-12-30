import type {
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';
import { t } from '../i18n';
import { getRagConversationFailureCopy } from './copy';
import type {
  RagConversationFailureKind,
  RagConversationOutcome,
} from './outcome';

/** What failed: producing an answer, storing one, storing the activity of a turn,
 * or the conversation itself. `reply` says that a valid answer is not a report. */
export type ConversationErrorKind =
  'generation' | 'save' | 'activity' | 'session' | 'reply';
type Intent = NonNullable<PendingTurn['requestIntent']>;

/** Every writer names what failed and whose request it was. An error without an
 * owner stays with the conversation, so no report surface can claim it. */
export const requestError = (
  error: string,
  errorKind: ConversationErrorKind,
  owner?: Pick<PendingTurn, 'requestIntent'>,
) => ({
  error,
  errorKind,
  errorIntent: owner?.requestIntent ?? ('conversation' as Intent),
});

export const generationError = (
  kind: RagConversationFailureKind,
  owner?: Pick<PendingTurn, 'requestIntent'>,
) => ({
  ...requestError(getRagConversationFailureCopy(kind), 'generation', owner),
  generationFailureKind: kind,
});

/** Restoring, deleting or reading a conversation belongs to no single request. */
export const sessionError = (error: string) => requestError(error, 'session');

export const removalError = (copy: 'deleteFailed' | 'restoreFailed') => {
  const deletionError = t(`ragConversation.conversation.${copy}`);
  return { ...sessionError(deletionError), deletionError };
};

/** The kind of an error that a Disease Possibility request owns. */
export function possibilityErrorKind(
  session: Pick<ConversationSession, 'errorIntent' | 'errorKind'>,
): ConversationErrorKind | undefined {
  return session.errorIntent === 'possibilities'
    ? session.errorKind
    : undefined;
}

/** Tell the user what the save actually produced without discarding a valid reply. */
export function completionNotice(
  outcome: Extract<RagConversationOutcome, { status: 'answer' }>,
  owner?: Pick<PendingTurn, 'requestIntent'>,
  retentionUnavailable?: boolean,
): Partial<ReturnType<typeof requestError>> {
  if (outcome.possibilityConversationOnly)
    return requestError(
      t('ragConversation.failurePossibilityConversationOnly'),
      'reply',
      owner,
    );
  return retentionUnavailable &&
    !outcome.committedAnswerMemory &&
    !outcome.alreadySavedAnswerMemory
    ? requestError(
        t('ragConversation.conversation.answerSaveSourceUnavailable'),
        'save',
        owner,
      )
    : {};
}

/** A positively changed source is the actionable terminal result. Secondary
 * tool-event persistence cannot replace that specific reason after finalization. */
export function unresolvedToolActivityWarning(
  session: ConversationSession,
  owner?: Pick<PendingTurn, 'requestIntent'>,
) {
  if (
    session.error &&
    session.errorKind === 'generation' &&
    session.generationFailureKind === 'stale_evidence'
  )
    return;
  return requestError(
    t('ragConversation.conversation.toolActivitySaveFailed'),
    'activity',
    owner,
  );
}
