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
import { withInlineVisitFormRecovery } from './visitEmbeddedResultCitations';

const retryReason =
  'Overview Visit requires record-backed clinician questions.';

function correctionFor(task: ReturnType<typeof visitQuestionPromptFor>) {
  return (reason: string) =>
    reason === retryReason
      ? 'Prepare a short structured list of questions for the clinician using the same admitted evidence. Do not ask the user for a goal. Keep exact citations, scope, and safety checks; do not invent a topic.'
      : task.correctionInstructionForInvalidResult?.(reason);
}

type VisitRecoveryInput = Readonly<{
  directOverview?: boolean;
  prepared?: { readonly overviewHealthContextTool?: EvidenceSearchTool };
}>;

/** Explicit false is the app-owned composer review. Standalone, Overview,
 * and legacy guided/PCC jobs keep their existing terminal contract. */
export function createOverviewVisitRecovery(
  input: VisitRecoveryInput,
  remote: boolean,
  provider?: LanguageModelProvider,
) {
  const recovery = selectVisitRecovery(input, remote, provider);
  if (
    input.directOverview !== false ||
    (remote && provider?.capabilities.nativeVisitToolGuidance)
  )
    return recovery;
  return {
    ...recovery,
    task: (task: ReturnType<typeof visitQuestionPromptFor>) =>
      withInlineVisitFormRecovery(recovery.task(task)),
  };
}

/** Direct remote uses the existing approval and exact legacy result policy. */
function selectVisitRecovery(
  input: VisitRecoveryInput,
  remote: boolean,
  provider?: LanguageModelProvider,
) {
  const enabled = input.directOverview === true;
  if (remote) {
    const recovery = createLegacyOverviewVisitRecovery(enabled, false);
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
  if (enabled && input.prepared?.overviewHealthContextTool === undefined)
    return createLegacyOverviewVisitRecovery(true, true);
  const local = createLocalOverviewVisitRecovery(enabled);
  return {
    ...local,
    observe: (next: (event: ConversationToolEvent) => void) => next,
    empty: () => undefined,
  };
}

/** One existing workflow recovery, with its original evidence and budgets.
 * Never interpret a provider question as proof that records are absent. */
function createLocalOverviewVisitRecovery(enabled: boolean) {
  return {
    task(task: ReturnType<typeof visitQuestionPromptFor>) {
      if (!enabled) return task;
      return {
        ...task,
        // The shared runtime admits only the already scoped tools and still
        // distinguishes read failure from a completed empty search.
        requiredToolEvidenceKinds: ['personal_record'] as const,
        validateResult(...args: Parameters<typeof task.validateResult>) {
          const result = task.validateResult(...args);
          if (result.status !== 'valid') return result;
          const { items, conflicts, coverage } = args[1].evidence;
          const citedQuestion =
            result.value.status === 'suggestions' &&
            result.value.questions.some(
              question =>
                question.kind === 'confirmed_fact' &&
                question.citations.some(
                  citation =>
                    citation.sourceKind === 'personal_record' ||
                    citation.sourceKind === 'reviewed_memory',
                ),
            );
          // A batch-wide conflict stays with the stock safe clarification
          // policy; never turn it into factual output or a lack of records.
          if (conflicts.length) return result;
          if (
            citedQuestion &&
            (coverage.some(
              row => row.sourceKind === 'personal_record' && !row.unavailable,
            ) ||
              items.some(item => item.sourceKind === 'personal_record'))
          )
            return result;
          return { status: 'invalid', reason: retryReason } as const;
        },
        correctionInstructionForInvalidResult: correctionFor(task),
      };
    },
  };
}

/** One existing workflow recovery, with its original evidence and budgets.
 * Never interpret a provider question as proof that records are absent. */
function createLegacyOverviewVisitRecovery(
  enabled: boolean,
  localRankedFallback: boolean,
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
          localRankedFallback &&
          event.status === 'completed' &&
          event.toolName === 'visit-question-personal-record-search' &&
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
      if (
        enabled &&
        admittedEmptyClarification &&
        !readFailed &&
        (!localRankedFallback || rankedEmptyCompleted) &&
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
        correctionInstructionForInvalidResult: correctionFor(task),
      };
    },
  };
}
