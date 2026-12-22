import type { TaskResponderContract } from '@orot/agent-runtime';
import { asQuestionObject } from './questionShape';
import {
  createVisitSelectionResultSchema,
  externalVisitSelectionResultSchema,
} from './clarificationSelection';
import { externalVisitQuestionResultSchema } from './taskPrompt';
import type { VisitQuestionTaskResult } from './taskContract';
import { recoverCorrectedVisitForm } from './recoverCorrectedVisitForm';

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

/** Only the known native result shapes can recover a missing mirror. The
 * provider still sees the same guided schema and prompt, and the graph still
 * binds every derived reference before ordinary task validation. */
function withVisitCitationReadCompatibility(
  task: TaskResponderContract<VisitQuestionTaskResult>,
): TaskResponderContract<VisitQuestionTaskResult> {
  const selectedClarifications =
    task.createResultSchema === createVisitSelectionResultSchema;
  if (task.createResultSchema && !selectedClarifications) return task;
  return {
    ...task,
    keepResultCitationWire: true,
    embeddedResultCitationIds: value =>
      embeddedVisitCitationIds(value, selectedClarifications),
  };
}

function withoutRepeatedCitations(instruction: string) {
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
    );
}

/** Opt in only the known original and bounded external Visit codecs.
 * Keep native guided/scoped contracts, unknown variants and caller budgets unchanged. */
export function withExternalVisitResult(
  task: TaskResponderContract<VisitQuestionTaskResult>,
): TaskResponderContract<VisitQuestionTaskResult> {
  const selectedClarifications =
    task.createResultSchema === createVisitSelectionResultSchema;
  if (task.createResultSchema && !selectedClarifications) return task;
  const { closedBoundedSystemPrompt, compactPortableResultInstructions } = task;
  return {
    ...task,
    // Some external writers repeat only their first reference at the top.
    // Keep every cited question, not the incomplete copy of its IDs.
    acceptPartialEmbeddedCitationMirror: true,
    embeddedResultCitationIds: value =>
      embeddedVisitCitationIds(value, selectedClarifications),
    ...(selectedClarifications
      ? { createResultSchema: externalVisitSelectionResultSchema }
      : { resultSchema: externalVisitQuestionResultSchema }),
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
  };
}

/** Select the existing external codec or the receive-only native compatibility. */
export function withVisitResultCodec(
  task: TaskResponderContract<VisitQuestionTaskResult>,
  kind: 'api' | 'legacy' | 'local',
): TaskResponderContract<VisitQuestionTaskResult> {
  if (kind === 'api') return withExternalVisitResult(task);
  return kind === 'local' ? withVisitCitationReadCompatibility(task) : task;
}

/** Preserve the chosen codec. Only known Visit wires expose their embedded citation binder. */
export function withInlineVisitFormRecovery(
  task: TaskResponderContract<VisitQuestionTaskResult>,
) {
  return task.embeddedResultCitationIds
    ? { ...task, recoverCorrectedSubset: recoverCorrectedVisitForm }
    : task;
}
