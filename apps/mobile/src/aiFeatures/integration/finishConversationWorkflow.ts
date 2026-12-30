import { appendConversationAppNotice } from '../../ragConversation/conversationA2UIAppNotices';
import type { ConversationMemoryReceipt } from './conversationMemoryReceipts';
import { observeConversationFinalHistory } from '../../ragConversation/conversationFinalizationDiagnostics';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { conversationGeneratedTools } from './conversationGeneratedTools';
import { conversationFallbackOutcome } from './conversationFallbackOutcome';
import { t } from '../../i18n';
import { finishRagConversation } from './finishRagConversation';

/** Both live and reconstructed workflows preserve final freshness, paging and retention gates. */
export async function finishConversationWorkflow(
  input: Omit<Parameters<typeof finishRagConversation>[0], 'continuation'> & {
    observer?: RagConversationObserver;
    priorDialogueOmitted?: boolean;
    generated: ReturnType<typeof conversationGeneratedTools>;
    localRetrievalFailed(): boolean;
    historyIsCurrent(): Promise<boolean>;
  },
): ReturnType<typeof finishRagConversation> {
  const committedSave =
    input.outcome.status === 'answer' &&
    (input.outcome.committedAnswerMemory ||
      input.outcome.alreadySavedAnswerMemory);
  // A stop or OS expiry after the save committed cannot turn a proven save into cancelled.
  if (committedSave && input.signal.aborted) return input.outcome;
  if (input.signal.aborted) return { status: 'failure', kind: 'cancelled' };
  const history = await observeConversationFinalHistory(
    () => input.historyIsCurrent(),
    input.signal,
  );
  // No continuation, fallback, preview or retention work owns a stopped turn.
  if (history === 'cancelled' || input.signal.aborted)
    return { status: 'failure', kind: 'cancelled' };
  if (
    history === 'rejected' &&
    input.outcome.status === 'answer' &&
    input.outcome.unsavedAnswerMemory
  ) {
    // The bookmark arbiter already refused the save. Preserve that body-free
    // verdict when its original also fails the final transcript check.
    return input.outcome;
  }
  const outdated =
    input.outcome.status === 'failure' &&
    input.outcome.kind === 'stale_evidence';
  if (history === 'rejected' || outdated) {
    const cause = await input.evidenceRefusal?.cause();
    if (history === 'rejected' || cause === 'unreadable')
      return {
        status: 'failure',
        kind:
          cause === 'changed'
            ? 'stale_evidence'
            : history === 'rejected' || input.reportIsCurrent
              ? 'retrieval_failed'
              : 'unavailable',
        discardUnverifiedDraft: true,
      };
  }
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

/** The provider cannot create a success receipt. Say only what the app proved.
 * `kept` is the list identity of a proven save, for its status line. */
export function answerMemoryOutcome(
  outcome: RagConversationOutcome,
  receipt: ConversationMemoryReceipt,
  kept?: string,
): RagConversationOutcome {
  if (receipt === 'not_attempted') return outcome;
  const said = (
    key: Parameters<typeof t>[0],
    result: Partial<Extract<RagConversationOutcome, { status: 'answer' }>>,
  ) =>
    ({ status: 'answer', answer: t(key), citations: [], ...result }) as const;
  if (receipt === 'not_saved' || receipt === 'report-not-saved')
    return outcome.status === 'failure' && outcome.kind === 'cancelled'
      ? outcome
      : said(
          receipt === 'not_saved'
            ? 'historyDisplay.answerMemoryNotSaved'
            : 'savedMemory.generatedReportUnavailable',
          { unsavedAnswerMemory: true },
        );
  if (receipt === 'already_saved')
    return said('historyDisplay.conversationMemoryAlreadySaved', {
      alreadySavedAnswerMemory: true,
    });
  return said(
    receipt === 'generated-report'
      ? 'savedMemory.generatedReportSaved'
      : 'historyDisplay.savedConversationMemory',
    { committedAnswerMemory: true, ...(kept && { keptMemory: kept }) },
  );
}
