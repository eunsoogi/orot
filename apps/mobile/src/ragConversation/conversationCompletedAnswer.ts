import { possibilityConversationOnlyField } from './conversationReportPresentation';
import { currentFileConversationAnswer } from './currentFileConversationTurn';
import type { RagConversationOutcome } from './outcome';
import { dailyReportFields } from './dailyReportSectionLayout';
import type { ConversationSession } from './conversationSessionTypes';
import type { createConversationTurnActivity } from './conversationTurnActivity';
import { bindLiveConversationA2UILocalDraft } from './conversationA2UILocalDraftFrames';
import { healthSummaryRetry } from './healthSummaryRetry';
import { answerUsesDeletedHealthEvidence } from './conversationHealthDeletion';
import { restoreFailedPrompt } from './conversationFailedPrompt';
import { completionNotice, getRagConversationFailureCopy } from './copy';
import { t } from '../i18n';

/** Attach a validated answer and keep each summary retry bound to its own message. */
export function conversationCompletedAnswer(input: {
  id: number;
  messageId: number;
  userMessageId: number;
  restorePromptToComposer: boolean;
  retainedTurnId?: string;
  retainedRequest?: Readonly<{
    toolMessageId: string;
    requestCreatedAt: string;
    answerCreatedAt?: () => string | undefined;
  }>;
  retentionUnavailable?: boolean;
  currentFile?: boolean;
  dailyReport?: ConversationSession['dailyReport'];
  copy: { noEvidence: string; insufficient: string };
  outcome: Exclude<
    RagConversationOutcome,
    { status: 'failure' | 'unavailable' }
  >;
  activity: ReturnType<typeof createConversationTurnActivity>;
  find: (id: number) => ConversationSession;
  update: (id: number, change: Partial<ConversationSession>) => void;
}) {
  const { id, messageId, outcome, activity, find, update } = input;
  const session = find(id);
  if (input.currentFile)
    return update(
      id,
      currentFileConversationAnswer(
        session,
        input.userMessageId,
        messageId,
        outcome,
      ),
    );
  if (
    session.pendingMessage?.withholdHealthBody &&
    outcome.status === 'answer' &&
    answerUsesDeletedHealthEvidence(
      outcome,
      session.pendingMessage.deletedHealthIds,
    )
  ) {
    const prompt = session.messages.find(
      item => item.id === input.userMessageId,
    );
    if (prompt)
      restoreFailedPrompt(
        find,
        update,
        id,
        prompt.content,
        prompt.id,
        getRagConversationFailureCopy('stale_evidence'),
        false,
        input.restorePromptToComposer,
      );
    return;
  }
  const clarification =
    outcome.status === 'insufficient' && outcome.guidance === 'visit_goal';
  if (clarification && input.retentionUnavailable) {
    // A save rejection cannot publish new local copy. Keep only the opening
    // already shown for this owner; never echo pending provider text or receipts.
    const { pendingMessage } = session;
    const opening = pendingMessage?.initialResponse;
    const messages = session.messages.map(message =>
      message.id === input.userMessageId
        ? { ...message, localClarification: true as const }
        : message,
    );
    if (
      pendingMessage &&
      !pendingMessage.withholdHealthBody &&
      opening &&
      opening.source !== 'receipt'
    )
      messages.push({
        id: pendingMessage.id,
        role: 'assistant',
        content: '',
        initialResponse: opening,
        // Pair only the already visible opening with its identical archive row.
        rejectedOpeningTurnId: input.retainedRequest?.toolMessageId,
        incomplete: true,
      });
    update(id, { pendingMessage: null, messages });
    const prompt = session.messages.find(
      message => message.id === input.userMessageId,
    );
    restoreFailedPrompt(
      find,
      update,
      id,
      prompt?.content ?? '',
      input.userMessageId,
      t('ragConversation.conversation.answerSaveFailed'),
      false,
      input.restorePromptToComposer,
    );
    return;
  }
  const content =
    outcome.status === 'answer'
      ? outcome.answer
      : outcome.status === 'no_evidence'
        ? input.copy.noEvidence
        : outcome.guidance === 'recording_selector'
          ? t('ragConversation.conversation.recordingSelectorClarification')
          : outcome.guidance === 'visit_goal'
            ? t('visitQuestions.conversation.clarifyGoal')
            : input.copy.insufficient;
  update(id, {
    pendingMessage: null,
    // A generated report is retained on its own message, not selected for every later prompt.
    ...(outcome.status === 'answer' && !session.error
      ? completionNotice(outcome, input.retentionUnavailable)
      : {}),
    messages: [
      ...find(id).messages.map(message => {
        if (message.role !== 'user' || message.id !== input.userMessageId)
          return message;
        if (!message.deliveryPending && !clarification) return message;
        // Terminal display settles this outgoing row before unrelated cleanup.
        // A local result is not a provider receipt; preserve only observed times.
        return {
          ...message,
          deliveryPending: false,
          ...(clarification ? { localClarification: true as const } : {}),
        };
      }),
      {
        id: messageId,
        role: 'assistant',
        answerCreatedAt:
          input.retainedRequest?.answerCreatedAt?.() ??
          new Date().toISOString(),
        ...(clarification ? { localClarification: true as const } : {}),
        content,
        initialResponse: session.pendingMessage?.withholdHealthBody
          ? undefined
          : session.pendingMessage?.initialResponse,
        previousOutputs:
          clarification || session.pendingMessage?.withholdHealthBody
            ? undefined
            : session.pendingMessage?.previousOutputs,
        ...(input.dailyReport ? { dailyReport: input.dailyReport } : {}),
        ...activity.metadata(session.pendingMessage?.withholdHealthBody),
        ...(!clarification && input.retainedTurnId
          ? { retainedTurnId: input.retainedTurnId }
          : {}),
        ...(outcome.status === 'answer'
          ? {
              ...dailyReportFields(outcome),
              ...possibilityConversationOnlyField(
                outcome.possibilityConversationOnly,
              ),
              ...(outcome.savedCitationSourceCount
                ? { savedCitationSourceCount: outcome.savedCitationSourceCount }
                : {}),
              ...(input.retainedTurnId && outcome.committedPossibilityOriginal
                ? {
                    committedPossibilityOriginal: true as const,
                    committedPossibilityCreatedAt:
                      input.retainedRequest?.requestCreatedAt,
                  }
                : {}),
              ...(input.retainedTurnId &&
              outcome.committedOverviewPossibilityOriginal
                ? {
                    committedOverviewPossibilityCreatedAt:
                      input.retainedRequest?.requestCreatedAt,
                  }
                : {}),
              ...(!outcome.completion &&
              !input.dailyReport &&
              !outcome.dailyReport &&
              !outcome.visitQuestions &&
              !outcome.healthSummary &&
              !outcome.healthPatternResult &&
              !outcome.retryHealthSummary &&
              !outcome.committedPossibilityOriginal &&
              !outcome.committedOverviewPossibilityOriginal &&
              !outcome.a2uiPresentation &&
              !session.pendingMessage?.withholdHealthBody
                ? { overviewPlainFinal: true as const }
                : {}),
              citations: outcome.citations,
              ...(outcome.localClaimPassages
                ? { localClaimPassages: outcome.localClaimPassages }
                : {}),
              ...(!input.retentionUnavailable &&
              !outcome.completion &&
              !session.pendingMessage?.withholdHealthBody &&
              session.pendingMessage?.id === messageId &&
              outcome.a2uiPresentation
                ? {
                    a2uiPresentation: bindLiveConversationA2UILocalDraft(
                      outcome.a2uiPresentation,
                      outcome.a2uiLocalDraft,
                    ),
                  }
                : {}),
              ...(input.retainedTurnId &&
              outcome.committedRecordingCitations?.target.turnId ===
                input.retainedTurnId
                ? {
                    archivedCitationTarget:
                      outcome.committedRecordingCitations.target,
                    savedCitations:
                      outcome.committedRecordingCitations.citations,
                  }
                : {}),
              ...(outcome.healthPatternResult
                ? { healthPatternResult: true as const }
                : {}),
              healthSources: outcome.healthSources,
              healthSummary: outcome.healthSummary,
              visitQuestions: outcome.visitQuestions,
              retryHealthSummary: outcome.retryHealthSummary
                ? healthSummaryRetry({
                    id,
                    messageId,
                    retry: outcome.retryHealthSummary,
                    find,
                    update,
                  })
                : undefined,
            }
          : { healthSources: [] }),
      },
    ],
  });
}
