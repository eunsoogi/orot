import { visitQuestionSchemaForSelection } from './taskPrompt';
import { validateVisitQuestionTaskResult } from './taskValidation';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import {
  clarificationKeys,
  clarificationQuestions,
} from './clarificationQuestions';
import { reportVisitQuestionValidation } from './validationDiagnostics';
import {
  clarificationQuestionsForContext,
  validateQuestionDecisionRelevance,
} from './questionDecisionRelevance';
import { asQuestionObject } from './questionShape';
import type { VisitQuestionResponderInput } from './taskContract';

export function visitClarificationIds(input: VisitQuestionResponderInput) {
  const allowed = clarificationQuestionsForContext(input);
  return clarificationKeys.filter((_, index) =>
    allowed.includes(clarificationQuestions[index]!),
  );
}

export function visitClarificationSchema(
  input: VisitQuestionResponderInput,
  implicitFactKind = false,
): JsonObject {
  const choices = visitClarificationIds(input);
  const priority = { enum: ['routine', 'important'] };
  return {
    oneOf: [
      {
        type: 'object',
        additionalProperties: false,
        required: [
          ...(implicitFactKind ? [] : ['kind']),
          'questionText',
          'rationale',
          'priority',
          'evidenceIds',
        ],
        properties: {
          kind: { const: 'confirmed_fact' },
          priority,
          questionText: { type: 'string', minLength: 2, maxLength: 300 },
          rationale: { type: 'string', minLength: 2, maxLength: 400 },
          evidenceIds: {
            type: 'array',
            minItems: 1,
            maxItems: 3,
            uniqueItems: true,
            items: { type: 'string', minLength: 1 },
          },
        },
      },
      ...(choices.length
        ? [
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'clarificationId', 'priority'],
              properties: {
                kind: { const: 'clarification' },
                clarificationId: { enum: choices },
                priority,
              },
            },
          ]
        : []),
    ],
  };
}

/** Recreate only a currently offered app pair; never normalize a model-invented question. */
export function expandVisitClarificationSelection(
  value: JsonValue,
  input: VisitQuestionResponderInput,
): JsonValue {
  const root = asQuestionObject(value);
  if (root?.status !== 'suggestions' || !Array.isArray(root.questions))
    return value;
  const allowed = visitClarificationIds(input);
  const questions: JsonValue[] = [];
  for (const entry of root.questions) {
    const q = asQuestionObject(entry);
    if (q?.kind !== 'clarification') {
      if (!q || Object.hasOwn(q, 'clarificationId')) return null;
      questions.push(entry);
      continue;
    }
    if (
      Object.keys(q).length !== 3 ||
      (q.priority !== 'routine' && q.priority !== 'important')
    )
      return null;
    const id = allowed.find(candidate => candidate === q.clarificationId);
    if (!id) return null;
    const pair = clarificationQuestions[clarificationKeys.indexOf(id)];
    if (!pair) return null;
    questions.push({
      kind: 'clarification',
      priority: q.priority,
      ...pair,
      evidenceIds: [],
    });
  }
  return { ...(value as JsonObject), questions };
}

export function createVisitSelectionResultSchema(
  input: VisitQuestionResponderInput,
) {
  return visitQuestionSchemaForSelection(visitClarificationSchema(input));
}

/** Remote output omits only the redundant confirmed-fact discriminator.
 * Clarifications still name an offered app choice and keep their literal kind. */
export function externalVisitSelectionResultSchema(
  input: VisitQuestionResponderInput,
) {
  return visitQuestionSchemaForSelection(visitClarificationSchema(input, true));
}

export function validateVisitClarificationResult(
  value: JsonValue,
  input: VisitQuestionResponderInput,
) {
  const result = validateQuestionDecisionRelevance(
    validateVisitQuestionTaskResult(
      expandVisitClarificationSelection(value, input),
      input,
    ),
    input,
  );
  reportVisitQuestionValidation(result, input.evidence);
  return result;
}
