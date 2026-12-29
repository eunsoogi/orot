import type { ConversationCheckpointPauseReason } from './conversationCheckpointInterruption';
import { completionNotice, generationError } from './conversationError';
import { possibilityReplyField } from './conversationReportPresentation';
import type { DisplayMessage } from './ConversationMessage';
import type {
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';
import {
  conversationEvidenceRejectsDraft,
  type RagConversationOutcome,
} from './outcome';
import type { ColdConversationSourceOwner } from '../aiFeatures/integration/coldConversationSourceResolvers';
import { answerUsesDeletedHealthEvidence } from './conversationHealthDeletion';

/** Replace only the adopted interrupted bubble; never append another question/answer pair.
 * The controller must still verify its current owner immediately before applying this pure result.
 */
export function replaceColdConversationAnswer(input: {
  session: ConversationSession;
  requestId: string;
  responseId: number;
  userMessageId: number;
  owner: ColdConversationSourceOwner;
  outcome: Extract<RagConversationOutcome, { status: 'answer' }>;
  committed: boolean;
  requestCreatedAt: string;
  request?: Pick<PendingTurn, 'requestIntent'>;
}) {
  const { session, outcome, owner } = input;
  const matches = session.messages.filter(
    message =>
      message.role === 'assistant' && message.toolMessageId === input.requestId,
  );
  const original = matches[0];
  if (
    session.quarantined ||
    matches.length !== 1 ||
    !original?.incomplete ||
    original.id !== input.responseId ||
    owner.requestId !== input.requestId ||
    !session.messages.some(
      message => message.id === input.userMessageId && message.role === 'user',
    ) ||
    (session.pendingMessage?.withholdHealthBody &&
      answerUsesDeletedHealthEvidence(
        outcome,
        session.pendingMessage.deletedHealthIds,
      ))
  )
    return undefined;
  // A resumed report or reply is announced like one that was never interrupted.
  const createdAt = input.committed ? input.requestCreatedAt : undefined;
  return {
    pendingMessage: null,
    ...completionNotice(outcome, input.request),
    messages: session.messages.map(message =>
      message === original
        ? {
            ...message,
            content: outcome.answer,
            citations: outcome.citations,
            ...(outcome.localClaimPassages
              ? { localClaimPassages: outcome.localClaimPassages }
              : {}),
            healthSources: outcome.healthSources,
            completion: outcome.completion,
            visitQuestions: outcome.visitQuestions,
            sourceOwner: Object.freeze({ ...owner }),
            retainedTurnId: input.committed ? input.requestId : undefined,
            ...possibilityReplyField(outcome),
            ...(createdAt && outcome.committedPossibilityOriginal
              ? {
                  committedPossibilityOriginal: true as const,
                  committedPossibilityCreatedAt: createdAt,
                }
              : createdAt && outcome.committedOverviewPossibilityOriginal
                ? { committedOverviewPossibilityCreatedAt: createdAt }
                : {}),
            coldResume: undefined,
            incomplete: undefined,
            interruptionReason: undefined,
            activity: undefined,
            streaming: undefined,
          }
        : message.id === input.userMessageId
          ? { ...message, failed: undefined }
          : message,
    ),
  } satisfies Partial<ConversationSession>;
}

/** A failed eligibility recheck hides only the stale button, preserving the interrupted preview. */
export function withoutColdRecovery(
  session: ConversationSession,
  responseId: number,
  outcome?: RagConversationOutcome,
) {
  const rejectDraft = outcome && conversationEvidenceRejectsDraft(outcome);
  return session.messages.flatMap(message => {
    if (message.id !== responseId) return [message];
    if (rejectDraft) {
      const pending = session.pendingMessage;
      const opening =
        pending?.id === responseId && !pending.withholdHealthBody
          ? (pending.initialResponse ?? message.initialResponse)
          : undefined;
      // Preserve only the independently reviewed opening on its exact original turn.
      return opening && opening.source !== 'receipt'
        ? [
            {
              id: message.id,
              role: 'assistant' as const,
              content: '',
              initialResponse: opening,
              rejectedOpeningTurnId: message.toolMessageId,
              incomplete: true,
            },
          ]
        : [];
    }
    return [
      {
        ...message,
        coldResume: undefined,
        ...coldPreviewPatch(session, message),
      },
    ];
  });
}

/** Terminal cold outcomes cannot offer the already-claimed execution again. */
export function coldOutcomeFailure(
  outcome: Exclude<RagConversationOutcome, { status: 'answer' }>,
  request: Pick<PendingTurn, 'requestIntent'>,
) {
  return generationError(
    outcome.status === 'failure' ? outcome.kind : 'unavailable',
    request,
  );
}

/** Promote only the matching pending preview, retaining deletion withholding across pause/Stop. */
export function coldPreviewPatch(
  session: ConversationSession,
  message: DisplayMessage,
): Partial<DisplayMessage> {
  const pending = session.pendingMessage;
  if (pending?.id !== message.id) return {};
  return {
    content: pending.withholdHealthBody ? '' : pending.content,
    sourceOwner: pending.sourceOwner ?? message.sourceOwner,
    ...(pending.withholdHealthBody
      ? {
          citations: [],
          healthSources: [],
          toolEvents: pending.toolEvents?.filter(
            event => event.inputSummary.sourceKind === 'external_medical',
          ),
        }
      : {}),
  };
}

/** Re-pause keeps the newest unvalidated draft in the same bubble, never in retained history. */
export function coldPausedMessages(
  session: ConversationSession,
  responseId: number,
  recovery: {
    attempt: number;
    reason: ConversationCheckpointPauseReason | 'expired';
  },
  sourceOwner: ColdConversationSourceOwner,
) {
  return session.messages.map(message =>
    message.id === responseId
      ? {
          ...message,
          ...coldPreviewPatch(session, message),
          sourceOwner,
          coldResume: { attempt: recovery.attempt },
          interruptionReason: recovery.reason,
        }
      : message,
  );
}
