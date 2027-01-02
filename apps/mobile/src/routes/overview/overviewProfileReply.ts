import { localFileCitationFor } from '../../ragConversation/ephemeralLocalFileCitations';
import { t } from '../../i18n';
import { overviewArtifactCopy } from './overviewArtifactCopy';
import type { OverviewReportKind } from './OverviewReportNavigation';
import {
  getRagConversationCopy,
  getRagConversationFailureCopy,
} from '../../ragConversation/copy';
import { possibilityErrorKind } from '../../ragConversation/conversationError';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  canPaintOverviewDirectPhoto,
  latestOverviewDisplayMessage,
  showsOverviewInterruption,
} from '../../ragConversation/overviewLiveConversationTurn';
import { restoredConversationInterruptionCopy } from '../../ragConversation/restoredConversationInterruptionCopy';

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
  >,
  canPaint: boolean,
  analysis?: OverviewReportKind,
  inlineErrorOwner?: 'possibilities',
) {
  if (!canPaint) return undefined;
  if (session.error.trim()) {
    // When the mounted Possibility surface owns inline error presentation,
    // suppress only the errors that it shows; every other failure
    // still surfaces in the floating reply bubble so they are never silently dropped.
    if (inlineErrorOwner === 'possibilities' && possibilityErrorKind(session))
      return undefined;
    // Draft-bound preflight errors stay in the composer; accepted photo
    // failures also surface their terminal reason in the avatar bubble.
    return session.errorSurface !== 'composerPreflight' &&
      session.errorSurface !== 'acceptedPhotoNotice'
      ? { type: 'error' as const, text: session.error }
      : undefined;
  }
  if (!session.busy) {
    const latest = latestOverviewDisplayMessage(session);
    if (
      showsOverviewInterruption(latest) &&
      latest.id !== session.dismissedOverviewPlainFinalId
    )
      return {
        type: 'error' as const,
        text:
          // Blank progress says nothing, so it never becomes an empty bubble.
          latest.activity?.trim() ||
          restoredConversationInterruptionCopy(latest.interruptionReason) ||
          // A failed answer is not told as an interruption.
          (latest.interruptionReason === 'provider-failed'
            ? getRagConversationFailureCopy('unavailable')
            : getRagConversationCopy().progressInterrupted),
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
