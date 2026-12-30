import { appendConversationAppNotice } from '../../ragConversation/conversationA2UIAppNotices';
import type { ConversationMemoryReceipt } from './conversationMemoryReceipts';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { conversationGeneratedTools } from './conversationGeneratedTools';
import { conversationFallbackOutcome } from './conversationFallbackOutcome';
import { t } from '../../i18n';
import { finishRagConversation } from './finishRagConversation';

/** Both live and reconstructed workflows preserve paging and retention gates. */
export async function finishConversationWorkflow(
  input: Omit<Parameters<typeof finishRagConversation>[0], 'continuation'> & {
    observer?: RagConversationObserver;
    priorDialogueOmitted?: boolean;
    generated: ReturnType<typeof conversationGeneratedTools>;
    localRetrievalFailed(): boolean;
  },
): ReturnType<typeof finishRagConversation> {
  const committedSave =
    input.outcome.status === 'answer' &&
    (input.outcome.committedAnswerMemory ||
      input.outcome.alreadySavedAnswerMemory);
  // A stop or OS expiry after the save committed cannot turn a proven save into cancelled.
  if (committedSave && input.signal.aborted) return input.outcome;
  if (input.signal.aborted) return { status: 'failure', kind: 'cancelled' };
  const continuation = input.generated.choose(input.outcome);
  input.observer?.onArtifactContinuation?.(continuation);
  const fallback = conversationFallbackOutcome(
    input.outcome,
    Boolean(continuation),
    input.localRetrievalFailed(),
  );
  return (
    fallback ??
    finishRagConversation({
      ...input,
      outcome:
        input.outcome.status === 'answer' && input.priorDialogueOmitted
          ? appendConversationAppNotice(
              input.outcome,
              t('ragConversation.conversation.priorDialogueOmitted'),
            )
          : input.outcome,
      continuation: Boolean(continuation),
    })
  );
}

/** The provider cannot create a success receipt. Render only a proven commit. */
export function answerMemoryOutcome(
  outcome: RagConversationOutcome,
  receipt: ConversationMemoryReceipt,
): RagConversationOutcome {
  // No save was called. A reply could still claim one, so say it was not
  // saved; missing consent or any other failure stays what it is.
  if (receipt === 'command-not-saved')
    return outcome.status === 'answer'
      ? answerMemoryOutcome(outcome, 'authored-not-saved')
      : outcome;
  if (
    (receipt === 'not_saved' ||
      receipt === 'authored-not-saved' ||
      receipt === 'report-not-saved') &&
    outcome.status === 'failure' &&
    outcome.kind === 'cancelled'
  )
    return outcome;
  if (receipt === 'not_saved' || receipt === 'authored-not-saved')
    return {
      status: 'failure',
      kind:
        receipt === 'authored-not-saved'
          ? 'authored_memory_not_saved'
          : 'answer_memory_not_saved',
      discardUnverifiedDraft: true,
    };
  if (receipt === 'report-not-saved')
    return {
      status: 'failure',
      kind: 'generated_report_unavailable',
      discardUnverifiedDraft: true,
    };
  if (receipt === 'history-saved')
    return outcome.status === 'answer'
      ? outcome
      : {
          status: 'answer',
          answer: t('historyDisplay.savedConversationMemory'),
          citations: [],
          committedAnswerMemory: true,
        };
  if (receipt === 'already_saved')
    return {
      status: 'answer',
      answer: t('historyDisplay.conversationMemoryAlreadySaved'),
      citations: [],
      alreadySavedAnswerMemory: true,
    };
  return receipt !== 'not_attempted'
    ? {
        status: 'answer',
        answer: t(
          receipt === 'generated-report'
            ? 'savedMemory.generatedReportSaved'
            : 'historyDisplay.savedConversationMemory',
        ),
        citations: [],
        committedAnswerMemory: true,
      }
    : outcome;
}
