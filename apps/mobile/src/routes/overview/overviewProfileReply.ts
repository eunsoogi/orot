import { t } from '../../i18n';
import { overviewArtifactCopy } from './overviewArtifactCopy';
import type { OverviewReportKind } from './OverviewReportNavigation';
import { getRagConversationCopy } from '../../ragConversation/copy';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  canPaintOverviewDirectPhoto,
  latestOverviewDisplayMessage,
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
) {
  if (!canPaint) return undefined;
  if (session.error.trim()) {
    // Composer preflight has its own local, draft-bound alert.
    return session.errorSurface !== 'composerPreflight'
      ? { type: 'error' as const, text: session.error }
      : undefined;
  }
  if (!session.busy) {
    const latest = latestOverviewDisplayMessage(session);
    // This private reply stays inside its owning mounted transcript.
    if (latest?.localOrdinaryDisplay) return undefined;
    if (
      latest?.role === 'assistant' &&
      latest.incomplete &&
      latest.interruptionReason &&
      latest.interruptionReason !== 'user-stopped' &&
      !latest.restoredHistory &&
      !latest.savedHistoryDisplayOnly &&
      !latest.previousDisplayOnly &&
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
      !latest.previousDisplayOnly &&
      !latest.historyUnavailable &&
      latest.id !== session.dismissedOverviewPlainFinalId &&
      latest.content.trim()
    )
      return {
        type: 'final' as const,
        messageId: latest.id,
        text: latest.content,
      };
    return undefined;
  }
  const pending = session.pendingMessage;
  const opening = pending?.initialResponse;
  // A local acknowledgement contains no model text or report data.
  // A reviewed opening takes precedence, and withheld bodies stay hidden.
  if (!pending || pending.withholdHealthBody) return undefined;
  return opening?.source !== 'receipt' && opening?.text.trim()
    ? { type: 'opening' as const, text: opening.text }
    : analysis
      ? {
          type: 'opening' as const,
          text: t(overviewArtifactCopy[analysis].generating),
        }
      : undefined;
}
