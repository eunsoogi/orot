import type { MultiAgentBudget } from '@orot/agent-runtime';
import { appDataReads } from '../../conversationTools/appDataReads';
import { diseaseHypothesisTask } from '../../diseaseHypotheses/task';
import { diseaseHypothesisMessages } from '../../diseaseHypotheses/diseaseHypothesisMessages';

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
  stageNativeInitialReadOnBudgetOverflow: true as const,
  // Only a completed local tool receipt may switch an oversized revision to
  // the shared bounded read/response stages. The first tool is unchanged.
  stageNativeRevisionOnBudgetOverflow: true as const,
  createMessages: (input: Parameters<typeof diseaseHypothesisMessages>[0]) =>
    diseaseHypothesisMessages(input, false),
  // Same tool schemas and validators; do not spend a local window narrating
  // behaviors already enforced by those contracts.
  nativeToolDescriptions: {
    [appDataReads.health]:
      'Read longitudinal measurements, medications, activity and sleep. Omit period for full history; use summary detail for broad topics.',
    [appDataReads.personal]:
      'Search relevant local records, transcripts and documents.',
    [appDataReads.memory]: 'Search reviewed local memory.',
    [appDataReads.documents]:
      'Read relevant imported medical documents. Distinguish the confirmed exam date from the import date.',
    [appDataReads.generated]: 'Search prior app analyses, not verified facts.',
    [appDataReads.conversation]: 'Search prior AI answers, not verified facts.',
    [appDataReads.research]: 'Search saved public research.',
    [appDataReads.personalSource]: 'Get the cited personal source.',
    [appDataReads.memorySource]: 'Get the cited reviewed memory.',
  },
  compactPortableResultInstructions:
    'JSON {type:"result",value:{hypotheses:[{title,summary,supportingEvidence,contraryEvidence,uncertainty,missingData}]},citations}. ' +
    '1–3 Korean hypotheses, no extra fields. String lengths: title 1–120, summary 1–1200, uncertainty 1–500. ' +
    'supportingEvidence: >=1 exact ID; contraryEvidence: 0+ exact IDs; both arrays, no duplicates. citations is their unique union. ' +
    'missingData: array of free-text strings, 1–160 characters each.',
  systemPrompt:
    'Korean tentative possibilities, no diagnoses or medication changes. Separate symptoms, observations and hypotheses; do not infer causation or current use. Prior AI is not fact. Cite personal support, contradictions and material limits. ' +
    'Read relevant documents; distinguish exam date from import date. Keep values and units exact. Literature only if needed, generic queries and separate public findings. ' +
    'Do not question valid records or infer facts from omitted data. Missing is not zero. Report material conflicts and urgent findings; missingData only requested or verified essential facts.',
};

export function diseasePublicContextTaskForBudget(
  budget: Pick<MultiAgentBudget, 'contextProfile'>,
) {
  return budget.contextProfile === 'analysis_8k'
    ? compactDiseaseTaskWithPublicContext
    : diseaseTaskWithPublicContext;
}
