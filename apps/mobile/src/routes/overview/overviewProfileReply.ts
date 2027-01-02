import { localFileCitationFor } from '../../ragConversation/ephemeralLocalFileCitations';
import { t } from '../../i18n';
import { overviewArtifactCopy } from './overviewArtifactCopy';
import type { OverviewReportKind } from './OverviewReportNavigation';
import { getRagConversationCopy } from '../../ragConversation/copy';
import { possibilityErrorKind } from '../../ragConversation/conversationError';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  canPaintOverviewDirectPhoto,
  latestOverviewDisplayMessage,
} from '../../ragConversation/overviewLiveConversationTurn';
import { restoredConversationInterruptionCopy } from '../../ragConversation/restoredConversationInterruptionCopy';
import {
  isVisitDraftNotStored,
  matchesOverviewVisitFailure,
} from '../../ragConversation/conversationVisitQuestions';
import type { OverviewActiveVisit } from './overviewInlineErrorOwnership';
import { isExplicitlyStoppedVisitMessage } from './overviewVisitFailureCopy';

/** Render only the current owned outcome, never an older or restored reply. */
export function overviewProfileReply(
  session: Pick<
    ConversationSession,
    | 'busy'
    | 'pendingMessage'
    | 'error'
    | 'errorSurface'
    | 'errorIntent'
    | 'errorKind'
    | 'messages'
    | 'currentDisplayMessages'
    | 'leaseRefreshRequired'
    | 'quarantined'
    | 'restoreFailed'
    | 'restoring'
    | 'dismissedOverviewPlainFinalId'
    | 'dismissedOverviewInterruptionId'
    | 'overviewVisitFailure'
  >,
  canPaint: boolean,
  analysis?: OverviewReportKind,
  inlineErrorOwner?: 'possibilities',
  activeVisit?: Pick<
    OverviewActiveVisit,
    'appointmentId' | 'appointmentFingerprint'
  >,
) {
  if (!canPaint) return undefined;
  const latest = latestOverviewDisplayMessage(session);
  const latestId = latest?.id ?? null;
  const visitFailureMatches = matchesOverviewVisitFailure(
    session.overviewVisitFailure,
    {
      latestMessageId: latestId,
      ...(activeVisit ? { appointment: activeVisit } : {}),
    },
  );
  const staleVisitErrorForActiveCard =
    Boolean(session.overviewVisitFailure && activeVisit) &&
    !visitFailureMatches &&
    (session.overviewVisitFailure!.latestMessageId === undefined ||
      session.overviewVisitFailure!.latestMessageId === latestId);
  if (!session.busy && visitFailureMatches && session.overviewVisitFailure) {
    return !session.overviewVisitFailure.bubbleDismissed
      ? { type: 'error' as const, text: session.overviewVisitFailure.text }
      : undefined;
  }
  if (session.error.trim()) {
    // When the mounted Possibility surface owns inline error presentation,
    // suppress only the errors that it shows; every other failure
    // still surfaces in the floating reply bubble so they are never silently dropped.
    if (inlineErrorOwner === 'possibilities' && possibilityErrorKind(session))
      return undefined;
    if (
      staleVisitErrorForActiveCard &&
      session.errorIntent === 'visit-questions' &&
      session.errorKind === 'generation'
    )
      return undefined;
    if (
      session.errorIntent === 'visit-questions' &&
      (session.errorKind === 'save' || session.errorKind === 'activity') &&
      latest?.visitQuestions &&
      isVisitDraftNotStored(latest.visitQuestions)
    )
      return undefined;
    // Draft-bound errors already have their own alert in the composer.
    return !session.errorSurface
      ? { type: 'error' as const, text: session.error }
      : undefined;
  }
  if (!session.busy) {
    if (isExplicitlyStoppedVisitMessage(latest)) return undefined;
    if (
      !staleVisitErrorForActiveCard &&
      latest?.role === 'assistant' &&
      latest.id !== session.dismissedOverviewInterruptionId &&
      latest.incomplete &&
      latest.interruptionReason &&
      latest.interruptionReason !== 'user-stopped' &&
      !latest.restoredHistory &&
      !latest.savedHistoryDisplayOnly &&
      !latest.historyUnavailable
    )
      return {
        type: 'error' as const,
        text:
          latest.activity ??
          restoredConversationInterruptionCopy(latest.interruptionReason) ??
          getRagConversationCopy().progressInterrupted,
      };
    if (
      latest?.role === 'assistant' &&
      latest.overviewPlainFinal &&
      (!latest.directPhotoReply || canPaintOverviewDirectPhoto(session)) &&
      !latest.incomplete &&
      !latest.streaming &&
      !latest.restoredHistory &&
      !latest.savedHistoryDisplayOnly &&
      !latest.historyUnavailable &&
      latest.id !== session.dismissedOverviewPlainFinalId &&
      latest.content.trim()
    ) {
      const fileSource = localFileCitationFor(latest);
      return {
        type: 'final' as const,
        messageId: latest.id,
        text: latest.content,
        ...(fileSource ? { fileSource } : {}),
      };
    }
    return undefined;
  }
  const pending = session.pendingMessage;
  const opening = pending?.initialResponse;
  // A local acknowledgement contains no model text or report data.
  // A reviewed opening takes precedence, and withheld bodies stay hidden.
  if (!pending || pending.withholdHealthBody) return undefined;
  return opening?.source !== 'receipt' && opening?.text.trim()
    ? { type: 'opening' as const, text: opening.text }
    : // Health Pattern Finder, the other analysis view, has no generation copy.
      analysis === 'possibilities'
      ? {
          type: 'opening' as const,
          text: t(overviewArtifactCopy[analysis].generating),
        }
      : undefined;
}
