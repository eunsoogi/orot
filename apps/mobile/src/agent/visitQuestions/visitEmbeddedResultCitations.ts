import type { TaskResponderContract } from '@orot/agent-runtime';
import { asQuestionObject } from './questionShape';
import {
  createVisitSelectionResultSchema,
  externalVisitSelectionResultSchema,
} from './clarificationSelection';
import { externalVisitQuestionResultSchema } from './taskPrompt';
import { unknownEvidenceCorrection } from './taskValidation';
import type { VisitQuestionTaskResult } from './taskContract';
import { recoverVisitQuestionSubset } from './recoverVisitQuestionSubset';

/** Collect IDs, not references or facts. The runtime binds every ID to the
 * exact current evidence; clinical and question validators still own acceptance. */
function embeddedVisitCitationIds(
  value: unknown,
  selectedClarifications: boolean,
): readonly string[] | undefined {
  const result = asQuestionObject(value);
  if (result?.status === 'needs_clarification') return [];
  if (
    result?.status !== 'suggestions' ||
    !Array.isArray(result.questions) ||
    result.questions.length < 1 ||
    result.questions.length > 5
  )
    return;
  const citations = new Set<string>();
  for (const raw of result.questions) {
    const question = asQuestionObject(raw);
    if (!question) return;
    const ids = question.evidenceIds;
    if (question.kind === 'clarification') {
      // The original contract validates an exact app-owned pair; bounded
      // selection validates an exact offered ID, with no model authored prose.
      if (
        selectedClarifications
          ? typeof question.clarificationId !== 'string' ||
            Object.hasOwn(question, 'evidenceIds')
          : !Array.isArray(ids) || ids.length !== 0
      )
        return;
      continue;
    }
    if (
      (question.kind !== undefined && question.kind !== 'confirmed_fact') ||
      !Array.isArray(ids) ||
      ids.length < 1 ||
      ids.length > 3 ||
      new Set(ids).size !== ids.length
    )
      return;
    for (const id of ids) {
      if (typeof id !== 'string' || id.length === 0) return;
      citations.add(id);
    }
  }
  return [...citations];
}

export function withoutRepeatedCitations(instruction: string) {
  return instruction
    .replace('{type:"result",value,citations}', '{type:"result",value}')
    .replace(
      'Citations = exact unique used IDs only.',
      'Do not repeat IDs in the envelope.',
    )
    .replace(
      'Citations = unique used IDs.',
      'Do not repeat IDs in the envelope.',
    )
    .replace(
      'citations contain their unique union',
      'the app collects them without an envelope repeat',
    )
    .replace('return an empty citations array.', 'omit outer citations.')
    .replaceAll(' and citations=[]', '')
    .replace(
      'Citations contain only the unique exact evidence IDs used in questions.',
      'Put evidence IDs only inside the questions that use them.',
    )
    .replace('exact envelope citation union', 'exact per-question evidence IDs')
    .replace(
      'cite only the unique IDs used',
      'do not add an outer citations field',
    );
}

/** Both known Visit wires select exact sources once, inside each question.
 * Only the existing API compatibility codec may accept a partial legacy mirror. */
export function withVisitResultCodec(
  task: TaskResponderContract<VisitQuestionTaskResult>,
  kind: 'api' | 'legacy' | 'local',
): TaskResponderContract<VisitQuestionTaskResult> {
  if (kind === 'legacy') return task;
  const selectedClarifications =
    task.createResultSchema === createVisitSelectionResultSchema;
  if (task.createResultSchema && !selectedClarifications) return task;
  const {
    closedBoundedSystemPrompt,
    compactPortableResultInstructions,
    correctionInstructionForInvalidEnvelope,
    correctionInstructionForInvalidResult,
  } = task;
  const selectCitationIds = (value: unknown) =>
    embeddedVisitCitationIds(value, selectedClarifications);
  return {
    ...task,
    systemPrompt: withoutRepeatedCitations(task.systemPrompt),
    embeddedResultCitationIds: selectCitationIds,
    recoverCorrectedSubset: recoverVisitQuestionSubset(
      task.validateResult,
      selectCitationIds,
    ),
    ...(kind === 'api' && {
      acceptPartialEmbeddedCitationMirror: true,
      ...(selectedClarifications
        ? { createResultSchema: externalVisitSelectionResultSchema }
        : { resultSchema: externalVisitQuestionResultSchema }),
    }),
    ...(closedBoundedSystemPrompt && {
      closedBoundedSystemPrompt: input => {
        const instruction = closedBoundedSystemPrompt(input);
        return instruction && withoutRepeatedCitations(instruction);
      },
    }),
    ...(compactPortableResultInstructions && {
      compactPortableResultInstructions: withoutRepeatedCitations(
        compactPortableResultInstructions,
      ),
    }),
    ...(correctionInstructionForInvalidEnvelope && {
      correctionInstructionForInvalidEnvelope: reason => {
        const instruction = correctionInstructionForInvalidEnvelope(reason);
        // An unknown ID needs its own rule: copy a supplied ID, never a new one.
        if (!instruction || instruction === unknownEvidenceCorrection)
          return instruction;
        return 'Return type=result and value. Use current evidenceIds only inside each supported question, not an outer citations field. Use only supplied evidence and preserve all safety and Korean question constraints.';
      },
    }),
    ...(correctionInstructionForInvalidResult && {
      correctionInstructionForInvalidResult: reason => {
        const instruction = correctionInstructionForInvalidResult(reason);
        return instruction && withoutRepeatedCitations(instruction);
      },
    }),
  };
}
