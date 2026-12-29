import type {
  EvidenceBatch,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { freshGuidedLookup } from './guidedLookupTask';
import { bindPossibilityClinicalRelevance } from './possibilityClinicalRelevance';
import { freshScopedConversationTask } from './scopedConversationSelection';
import {
  historicalCitationRequirement,
  scopedCitationRequirement,
} from './conversationInstructionBlocks';
import type { RagConversationRunOptions } from './service';
import { takesSavingGuidance, withSavingGuidance } from './savingGuidanceTask';
import type { GroundedRagAnswer } from './task';
import { isObject } from './taskHistory';

type Task = TaskResponderContract<GroundedRagAnswer>;
const missingSource = 'A selected-source answer requires a current citation.';
const historicalSource =
  'A selected generated artifact is prior output, not new evidence.';
const sourceGuidance =
  'For facts from the source attached to this turn, medical or not, use answerKind=grounded. The application retains the sole consulted source; when more than one source is supplied, cite only the evidence used. For a saved generated artifact use prior_output. If the selected source cannot support the answer, clarify rather than invent facts.';

/** The wire shape is unchanged; describe grounded answers for any attachment, not only health facts. */
function selectedSourceSchema(schema: JsonObject): JsonObject {
  const properties = schema.properties;
  if (!isObject(properties) || !isObject(properties.answerKind)) return schema;
  return {
    ...schema,
    properties: {
      ...properties,
      answerKind: {
        ...properties.answerKind,
        description: sourceGuidance,
      },
    },
  } as JsonObject;
}

/** All explicit selected sources share the existing graph, validated references,
 * clinical checks and final source owner. A model's broad conversation label
 * cannot discard an attachment or turn its facts into an uncited answer. */
function selectedSourceTask(
  base: Task,
  resolve: RagConversationRunOptions['resolveLocalEvidenceIdentity'],
): Task {
  return {
    ...base,
    // Selected-source turns are isolated fresh sends, never cold continuations.
    taskVersion: `${base.taskVersion}-selected-source`,
    systemPrompt: `${base.systemPrompt
      .replace(historicalCitationRequirement, '')
      .replace(scopedCitationRequirement, '')} ${sourceGuidance}`,
    resultSchema: selectedSourceSchema(base.resultSchema),
    createResultSchema(input, jsonPrompt) {
      return selectedSourceSchema(
        base.createResultSchema?.(input, jsonPrompt) ?? base.resultSchema,
      );
    },
    // Let the shared runtime bind the actual cited IDs before deciding the
    // answer kind. No new IDs are generated or accepted outside the live set.
    isEvidenceIndependentResult: () => false,
    appOwnedConsultedCitationIds(value, input: TaskResponderInput) {
      // This is a whole-source reference, not attribution of individual
      // sentences. The isolated route has the exact live registry, and the
      // shared binder/revalidation still owns final admission.
      const [item] = input.evidence.items;
      if (!item || input.evidence.items.length !== 1 || !resolve?.(item))
        return;
      if (
        !isObject(value) ||
        typeof value.answer !== 'string' ||
        !value.answer.trim()
      )
        return;
      const attributable =
        item.sourceKind === 'generated_artifact'
          ? value.answerKind === 'prior_output'
          : item.sourceKind === 'personal_record' &&
            (value.answerKind === 'grounded' ||
              value.answerKind === 'conversation');
      return attributable ? [item.evidenceId] : undefined;
    },
    correctionInstructionForInvalidResult(reason) {
      return reason === missingSource || reason === historicalSource
        ? sourceGuidance
        : base.correctionInstructionForInvalidResult?.(reason);
    },
    validateResult(value, input, citations = []) {
      if (!citations.length && input.evidence.items.length)
        return { status: 'invalid', reason: missingSource };
      if (isObject(value) && value.answerKind === 'conversation') {
        if (citations.some(ref => ref.sourceKind === 'generated_artifact'))
          return { status: 'invalid', reason: historicalSource };
        // The app selected this source; an exact current citation proves the
        // grounding route, not the factual accuracy of the model's prose.
        // Continue through the original validator and live owner reproof.
        return base.validateResult(
          { ...value, answerKind: 'grounded' },
          input,
          citations,
        );
      }
      return base.validateResult(value, input, citations);
    },
  };
}

/** Bind the current task once, leaving the ordinary and historical contracts intact. */
export function bindCurrentConversationTask(
  options: RagConversationRunOptions,
  initialEvidence: EvidenceBatch,
): Task {
  // Routed analysis retains its report contract; ordinary fresh conversation
  // shares scoped instructions. Apply the existing save guidance and selected
  // source owner to that chosen task without changing either one's authority.
  const bound =
    options.entryIntent === 'possibilities'
      ? bindPossibilityClinicalRelevance(
          freshGuidedLookup(options),
          options.resolveLocalEvidenceIdentity,
        )
      : freshScopedConversationTask(options, initialEvidence);
  const task = takesSavingGuidance(options) ? withSavingGuidance(bound) : bound;
  return options.selectedSource
    ? selectedSourceTask(task, options.resolveLocalEvidenceIdentity)
    : task;
}
