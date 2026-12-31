import { t } from '../../i18n';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type {
  RagConversationFailureKind,
  RagConversationOutcome,
} from '../../ragConversation/outcome';
import { overviewProfileReply } from './overviewProfileReply';

/** A refused answer reads the same whether an adapter or the shared runtime
 * refused it. Other failures use the shared sentence of their kind. */
function visitFailureCopy(kind: RagConversationFailureKind) {
  if (kind === 'retrieval_failed')
    return t('overview.widget.visit.recordsUnread');
  return kind === 'validation_failed' || kind === 'provider_response_malformed'
    ? t('overview.widget.visit.answerUnverified')
    : getRagConversationFailureCopy(kind);
}

export function visitOutcomeCopy(result: RagConversationOutcome) {
  // A turn that ended by itself is an interruption, which the bubble names.
  return result.status === 'failure' && result.kind !== 'cancelled'
    ? visitFailureCopy(result.kind)
    : undefined;
}

/** One failed press has one cause. The card and the reply bubble both read the
 * text that this returns, so neither is blank and neither names another cause. */
export function captureOverviewVisitFailure(
  store: ConversationSessions,
  sessionId: number,
) {
  const read = () =>
    store.getSnapshot().sessions.find(row => row.id === sessionId);
  const last = read()?.messages.at(-1);
  let ended = last;
  return {
    /** The press is over; a later message belongs to another request. */
    ended() {
      ended = read()?.messages.at(-1);
    },
    tell(cause: string | undefined) {
      const session = read();
      const shown =
        session && !session.busy && (session.error.trim() || ended !== last)
          ? overviewProfileReply(session, true)?.text
          : undefined;
      const text =
        cause ?? shown ?? getRagConversationFailureCopy('unavailable');
      const latest = session?.messages.at(-1);
      if (
        session &&
        !session.busy &&
        latest === ended &&
        // The person's own Stop needs no notice.
        !(ended !== last && latest?.interruptionReason === 'user-stopped') &&
        shown !== text
      )
        store.setError(sessionId, text);
      return text;
    },
  };
}
