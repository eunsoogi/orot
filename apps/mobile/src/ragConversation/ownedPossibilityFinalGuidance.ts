import type {
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import {
  checkOwnedPossibilityReferences,
  invalidSupportingEvidence,
  supportingEvidenceRule,
} from './ownedPossibilityReportReferences';

const guidance =
  'For a grounded result, write all five report fields as nonblank Korean body text. No Markdown headings or repeated section labels. Describe observed facts, tentative explanations, supporting or contrary evidence, unknowns, and questions for a clinician. State uncertainty instead of inventing facts.';
const legacyCitationGuide =
  'Put unique supplied evidence IDs only in citations, never in report prose.';

/** Scope grounded body guidance and exact reference binding to the app-owned final. */
export function ownedPossibilityFinalGuidance<T>(
  task: TaskResponderContract<T>,
  enabled: boolean,
  isPackedFinal: (input: TaskResponderInput) => boolean,
  separateReferences = false,
): Pick<TaskResponderContract<T>, 'structuredStagedSystemPrompt'> &
  Partial<
    Pick<
      TaskResponderContract<T>,
      'validateResult' | 'correctionInstructionForInvalidResult'
    >
  > {
  if (!enabled) return {};
  return {
    structuredStagedSystemPrompt(input) {
      const original = task.scopedFinalSystemPrompt?.(input);
      return isPackedFinal(input)
        ? `${original ?? task.systemPrompt} ${guidance} ${separateReferences ? supportingEvidenceRule : legacyCitationGuide}`
        : original;
    },
    ...(separateReferences && {
      correctionInstructionForInvalidResult(reason: string) {
        return reason === invalidSupportingEvidence
          ? 'Return the complete report using the same grounded body requirements. ' +
              supportingEvidenceRule
          : task.correctionInstructionForInvalidResult?.(reason);
      },
    }),
    ...(separateReferences && {
      validateResult(value, input, citations) {
        if (!isPackedFinal(input))
          return task.validateResult(value, input, citations);
        const report = checkOwnedPossibilityReferences(value, input, citations);
        return report
          ? task.validateResult(report.value, input, citations)
          : { status: 'invalid', reason: invalidSupportingEvidence };
      },
    }),
  };
}
