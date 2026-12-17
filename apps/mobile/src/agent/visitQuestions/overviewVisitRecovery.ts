import type { visitQuestionPromptFor } from './compactVisitQuestionPrompt';

const retryReason =
  'Overview Visit requires record-backed clinician questions.';

/** One existing workflow recovery, with its original evidence and budgets.
 * Never interpret a provider question as proof that records are absent. */
export function createOverviewVisitRecovery(enabled: boolean) {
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
        correctionInstructionForInvalidResult(reason: string) {
          return reason === retryReason
            ? 'Prepare a short structured list of questions for the clinician using the same admitted evidence. Do not ask the user for a goal. Keep exact citations, scope, and safety checks; do not invent a topic.'
            : task.correctionInstructionForInvalidResult?.(reason);
        },
      };
    },
  };
}
