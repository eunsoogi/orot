import { t } from '../../i18n';
import type { ConversationToolEvent } from '@orot/agent-runtime';
import type { visitQuestionPromptFor } from './compactVisitQuestionPrompt';

const retryReason =
  'Overview Visit requires record-backed clinician questions.';

/** One existing workflow recovery, with its original evidence and budgets.
 * Never interpret a provider question as proof that records are absent. */
export function createOverviewVisitRecovery(enabled: boolean) {
  let admittedEmptyClarification: string | undefined;
  let readFailed = false;
  return {
    observe(event: ConversationToolEvent) {
      if (
        event.status === 'failed' ||
        event.status === 'interrupted' ||
        event.status === 'cancelled'
      )
        readFailed = true;
    },
    empty(result: {
      readonly status: string;
      readonly message?: string;
      readonly value?: { readonly status: string; readonly message?: string };
    }) {
      if (
        enabled &&
        admittedEmptyClarification &&
        !readFailed &&
        ((result.status === 'result' &&
          result.value?.status === 'needs_clarification' &&
          result.value.message === admittedEmptyClarification) ||
          (result.status === 'needs_clarification' &&
            result.message === admittedEmptyClarification))
      )
        return {
          status: 'no_evidence',
          message: t('ragConversation.noEvidence'),
        } as const;
    },
    task(task: ReturnType<typeof visitQuestionPromptFor>) {
      if (!enabled) return task;
      return {
        ...task,
        validateResult(...args: Parameters<typeof task.validateResult>) {
          admittedEmptyClarification = undefined;
          const result = task.validateResult(...args);
          if (
            result.status !== 'valid' ||
            result.value.status !== 'needs_clarification'
          )
            return result;
          const { items, conflicts, coverage } = args[1].evidence;
          // Do not count an appointment-only or unrelated source as a visit topic.
          if (
            items.some(
              item =>
                item.sourceKind === 'personal_record' ||
                item.sourceKind === 'reviewed_memory',
            )
          )
            return { status: 'invalid', reason: retryReason } as const;
          const emptyRead =
            !items.length &&
            !conflicts.length &&
            coverage.some(row => row.sourceKind === 'personal_record') &&
            coverage.every(
              row =>
                row.returnedCount === 0 &&
                !row.gaps.length &&
                !row.truncated &&
                !row.unavailable &&
                !row.nextCursor,
            );
          if (emptyRead) admittedEmptyClarification = result.value.message;
          return result;
        },
        correctionInstructionForInvalidResult(reason: string) {
          return reason === retryReason
            ? 'Prepare a short structured list of questions for the clinician using the same admitted evidence. Do not ask the user for a goal. Keep exact citations, scope, and safety checks; do not invent a topic.'
            : task.correctionInstructionForInvalidResult?.(reason);
        },
      };
    },
  };
}
