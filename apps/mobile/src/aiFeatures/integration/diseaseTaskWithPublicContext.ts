import type { MultiAgentBudget } from '@orot/agent-runtime';
import { diseaseHypothesisTask } from '../../diseaseHypotheses/task';

/** Public explanations cannot by themselves establish a possibility for this person. */
export const diseaseTaskWithPublicContext = {
  ...diseaseHypothesisTask,
  requiredToolEvidenceKinds: ['personal_record'] as const,
  projectStreamedText: (
    ...args: Parameters<
      NonNullable<typeof diseaseHypothesisTask.projectStreamedText>
    >
  ) =>
    args[1].evidence.items.some(item => item.sourceKind !== 'external_medical')
      ? diseaseHypothesisTask.projectStreamedText?.(...args)
      : undefined,
  validateResult: (
    ...args: Parameters<typeof diseaseHypothesisTask.validateResult>
  ) => {
    const result = diseaseHypothesisTask.validateResult(...args);
    if (result.status !== 'valid') return result;
    if (
      result.value.hypotheses.some(
        item =>
          !item.supportingEvidence.some(
            reference => reference.sourceKind !== 'external_medical',
          ),
      )
    ) {
      return {
        status: 'invalid' as const,
        reason: 'Each possibility needs supporting personal evidence.',
      };
    }
    return result;
  },
};

/** Use the same task, tools and validators; only fresh bounded Disease copy is shorter. */
const compactDiseaseTaskWithPublicContext = {
  ...diseaseTaskWithPublicContext,
  systemPrompt:
    'Korean tentative possibilities; no diagnoses or medication changes. Cite supplied support and contradictions. Separate observations, reported symptoms and hypotheses. Do not infer symptoms, causation or current usage from measurements or registration. Drugs, recorded doses, activity and measurements count; photos and transcripts are optional. Prior AI is context, not fact. ' +
    'Search relevant imported documents. Cite title and exam date or unconfirmed; import date is not exam date. Copy exact values and units; state material limits. If needed, search literature after local reads with generic terms, no private detail. Separate publication findings from personal facts. ' +
    'State observed value, unit and scope. Do not question validity, logging, devices or measurement context. Omit unsupported comparisons. Report material conflicts, failures and urgent findings. Missing or failed is not zero; empty is about records. missingData only requested or verified essential facts.',
};

export function diseasePublicContextTaskForBudget(
  budget: Pick<MultiAgentBudget, 'contextProfile'>,
) {
  return budget.contextProfile === 'analysis_8k'
    ? compactDiseaseTaskWithPublicContext
    : diseaseTaskWithPublicContext;
}
