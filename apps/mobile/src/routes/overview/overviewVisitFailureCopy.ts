import { t } from '../../i18n';
import {
  getRagConversationCopy,
  getRagConversationFailureCopy,
} from '../../ragConversation/copy';
import type { ConversationRecoveryReason } from '../../ragConversation/conversationExecutionLease';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type {
  RagConversationFailureKind,
  RagConversationOutcome,
} from '../../ragConversation/outcome';
import { latestOverviewDisplayMessage } from '../../ragConversation/overviewLiveConversationTurn';

/** Maps At a Glance visit generation failures without altering Conversation copy. */
export function overviewVisitFailureCopyForKind(
  kind: RagConversationFailureKind,
): string | undefined {
  switch (kind) {
    case 'cancelled':
      return undefined;
    case 'retrieval_failed':
      return t('overview.widget.visit.recordsUnread');
    case 'validation_failed':
    case 'provider_response_malformed':
      return t('overview.widget.visit.answerUnverified');
    case 'provider_refused':
      return t('overview.widget.visit.failureRefused');
    case 'required_evidence_tool_missing':
      return t('overview.widget.visit.failureRequiredToolMissing');
    case 'provider_output_length':
      return t('overview.widget.visit.failureOutputLength');
    case 'unavailable':
      return t('overview.widget.visit.failureUnknown');
    default:
      return getRagConversationFailureCopy(kind);
  }
}

/** Maps lifecycle interruptions for At a Glance Visit Questions; explicit stop is silent. */
export function overviewVisitInterruptionCopy(
  reason: ConversationRecoveryReason | undefined,
): string | undefined {
  switch (reason) {
    case 'user-stopped':
      return undefined;
    case 'protected-data':
      return t('overview.widget.visit.interruptedProtectedData');
    case 'lease-denied':
    case 'bridge-unavailable':
    case 'lease-check-failed':
    case 'expired':
      return t('overview.widget.visit.interruptedOther');
    case 'provider-failed':
    case undefined:
      return t('overview.widget.visit.failureUnknown');
    default:
      return t('overview.widget.visit.interruptedOther');
  }
}

export function isExplicitlyStoppedVisitMessage(
  message: ReturnType<typeof latestOverviewDisplayMessage>,
): boolean {
  if (!message || message.role !== 'assistant' || !message.incomplete)
    return false;
  if (message.interruptionReason === 'user-stopped') return true;
  return (
    !message.interruptionReason &&
    message.activity === getRagConversationCopy().progressCancelled
  );
}

/** Resolves one canonical cause string shared between the card and floating bubble. */
export function resolveOverviewVisitFailureText(input: {
  readonly outcome?: RagConversationOutcome;
  readonly session?: Pick<
    ConversationSession,
    | 'error'
    | 'errorKind'
    | 'generationFailureKind'
    | 'messages'
    | 'currentDisplayMessages'
  >;
}):
  | { readonly stopped: true }
  | { readonly stopped: false; readonly text: string } {
  const latest = input.session
    ? latestOverviewDisplayMessage(input.session)
    : undefined;
  if (
    (input.outcome?.status === 'failure' &&
      input.outcome.kind === 'cancelled') ||
    input.session?.generationFailureKind === 'cancelled'
  ) {
    if (isExplicitlyStoppedVisitMessage(latest)) return { stopped: true };
    if (
      latest?.role === 'assistant' &&
      latest.incomplete &&
      latest.interruptionReason !== undefined
    ) {
      const text = overviewVisitInterruptionCopy(latest.interruptionReason);
      return text ? { stopped: false, text } : { stopped: true };
    }
    // Non-user cancellations (e.g. a self-cancelled public lookup) share one Decision 9 copy.
    return {
      stopped: false,
      text: t('overview.widget.visit.interruptedOther'),
    };
  }
  if (isExplicitlyStoppedVisitMessage(latest)) return { stopped: true };
  if (input.outcome?.status === 'failure') {
    const text = overviewVisitFailureCopyForKind(input.outcome.kind);
    return text ? { stopped: false, text } : { stopped: true };
  }
  if (input.session?.generationFailureKind) {
    const text = overviewVisitFailureCopyForKind(
      input.session.generationFailureKind,
    );
    return text ? { stopped: false, text } : { stopped: true };
  }
  if (
    latest?.role === 'assistant' &&
    latest.incomplete &&
    !latest.restoredHistory &&
    !latest.savedHistoryDisplayOnly
  ) {
    const text = overviewVisitInterruptionCopy(latest.interruptionReason);
    return text ? { stopped: false, text } : { stopped: true };
  }
  return {
    stopped: false,
    text: t('overview.widget.visit.failureUnknown'),
  };
}
