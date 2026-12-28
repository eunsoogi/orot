import {
  supportsProviderDefaultReportOutput,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { t } from '../../i18n';
import type {
  ConversationToolEvent,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { visitQuestionPromptFor } from './compactVisitQuestionPrompt';
import {
  noTopicAfterCompleteRead,
  NO_SUPPORTED_OVERVIEW_VISIT_TOPIC,
} from './completeOverviewVisitContract';
import { withVisitReadFailure } from './overviewVisitReadFailure';

const retryReason =
  'Overview Visit requires record-backed clinician questions.';

function correctionFor(task: ReturnType<typeof visitQuestionPromptFor>) {
  return (reason: string) =>
    reason === retryReason
      ? 'Prepare a short structured list of questions for the clinician using the same admitted evidence. Do not ask the user for a goal. Keep exact citations, scope, and safety checks; do not invent a topic. If the evidence supports no useful topic, return needs_clarification with message=' +
        NO_SUPPORTED_OVERVIEW_VISIT_TOPIC +
        ' and no citations.'
      : task.correctionInstructionForInvalidResult?.(reason);
}

type VisitRecoveryInput = Readonly<{
  directOverview?: boolean;
  prepared?: { readonly overviewHealthContextTool?: EvidenceSearchTool };
}>;

/** Every model shares the same Overview Visit recovery and result policy. */
export function createOverviewVisitRecovery(
  input: VisitRecoveryInput,
  provider?: LanguageModelProvider,
) {
  const recovery = selectVisitRecovery(input, provider);
  return input.directOverview === true
    ? withVisitReadFailure(recovery)
    : recovery;
}

function selectVisitRecovery(
  input: VisitRecoveryInput,
  provider?: LanguageModelProvider,
) {
  const enabled = input.directOverview === true;
  const hasCanonicalHealthTool =
    input.prepared?.overviewHealthContextTool !== undefined;
  const recovery = createSharedOverviewVisitRecovery(
    enabled,
    hasCanonicalHealthTool,
  );
  if (!provider || !supportsProviderDefaultReportOutput(provider))
    return recovery;
  return {
    ...recovery,
    task: (task: ReturnType<typeof visitQuestionPromptFor>) => ({
      ...recovery.task(task),
      providerDefaultReportOutput: true as const,
    }),
  };
}

/** One shared workflow recovery for all models, with its original evidence and
 * budgets. Never interpret a provider question as proof that records are absent,
 * and accept valid uncited clarification suggestions identically across models. */
function createSharedOverviewVisitRecovery(
  enabled: boolean,
  hasCanonicalHealthTool: boolean,
) {
  let admittedEmptyClarification: string | undefined;
  let readFailed = false;
  let rankedEmptyCompleted = false;
  return {
    observe(next: (event: ConversationToolEvent) => void) {
      return (event: ConversationToolEvent) => {
        if (
          event.status === 'failed' ||
          event.status === 'interrupted' ||
          event.status === 'cancelled'
        )
          readFailed = true;
        if (
          !hasCanonicalHealthTool &&
          event.status === 'completed' &&
          event.toolName === 'local-personal-records' &&
          event.inputSummary.sourceKind === 'personal_record' &&
          event.resultSummary?.referenceCount === 0 &&
          event.sources.length === 0
        )
          rankedEmptyCompleted = true;
        next(event);
      };
    },
    empty(result: {
      readonly status: string;
      readonly message?: string;
      readonly value?: { readonly status: string; readonly message?: string };
    }) {
      // When the canonical health period tool is present, directOverviewVisitEvidence
      // certifies an empty 30-day period directly instead of accepting a ranked read.
      if (
        enabled &&
        !hasCanonicalHealthTool &&
        admittedEmptyClarification &&
        !readFailed &&
        rankedEmptyCompleted &&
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
          const noTopic = noTopicAfterCompleteRead(...args);
          if (noTopic) return noTopic;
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
        correctsResultOverIncompleteEvidence: true as const,
        correctionInstructionForInvalidResult: correctionFor(task),
      };
    },
  };
}
