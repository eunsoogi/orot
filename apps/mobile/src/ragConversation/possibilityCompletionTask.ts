import type {
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';
import type { GroundedRagAnswer } from './task';
import { isObject } from './taskHistory';

/** Distinct replay version for the optional completion field on possibility reports.
 * Earlier checkpoints keep their original schema and prompt bytes unchanged. */
export const possibilityCompletionTaskVersion = '78-completion' as const;

export const possibilityClinicalVersions = [
  '73',
  '75',
  '77',
  '78',
  possibilityCompletionTaskVersion,
  '84',
  '86',
  '88',
  '86p1',
  '88p1',
  '84-ordered',
  '88-ordered',
  '88-ordered-p1',
] as const;

export const possibilityCompletionField = {
  type: 'string',
  enum: ['complete', 'partial'],
  description:
    'Set to partial only when the report cannot be completed from the available evidence; omit or set to complete for a finished report.',
} as const;

export const possibilityCompletionTemplateSuffix =
  ' Set completion="partial" only when the report cannot be completed from the available evidence; otherwise omit completion or set it to "complete".';

export const possibilityCompletionPortableSuffix =
  ' Include optional completion:"partial" only when the report cannot be completed from the available evidence.';

export function supportsPossibilityCompletion(version: string) {
  return version === possibilityCompletionTaskVersion;
}

export function compactPossibilityAnswerTemplate(version: string) {
  return supportsPossibilityCompletion(version)
    ? 'Report: observations, explanations, evidence, unknowns, nextSteps without headings. Set completion="partial" if incomplete. Clarification/refusal/prior output: string.'
    : 'Report: observations, explanations, evidence, unknowns, nextSteps without headings. Clarification/refusal/prior output: string.';
}

export function portablePossibilityCompletionText(version: string) {
  return supportsPossibilityCompletion(version)
    ? possibilityCompletionPortableSuffix
    : '';
}

/** Validate optional completion on consulted possibility responses. Returns
 * undefined when absent, an object to merge when valid, or null when invalid. */
export function decodeConsultedCompletion(
  value: Record<string, unknown>,
  allowCompletion: boolean,
): { completion: 'complete' | 'partial' } | undefined | null {
  if (!Object.hasOwn(value, 'completion')) return undefined;
  if (
    !allowCompletion ||
    (value.completion !== 'complete' && value.completion !== 'partial')
  )
    return null;
  return { completion: value.completion };
}

/** Decode a consulted grounded possibility response, preserving optional completion. */
export function decodeConsultedPossibilityValue(
  value: Record<string, unknown>,
  names: readonly string[],
  allowCompletion: boolean,
  stripLabel: (name: string, field: string) => string,
): JsonObject | undefined {
  const completion = decodeConsultedCompletion(value, allowCompletion);
  if (
    completion === null ||
    value.answerKind !== 'grounded' ||
    Object.keys(value).length !== names.length + 1 + (completion ? 1 : 0)
  )
    return;
  const answer: Record<string, string> = {};
  for (const name of names) {
    const field = value[name];
    if (
      !Object.hasOwn(value, name) ||
      typeof field !== 'string' ||
      !field.trim()
    )
      return;
    answer[name] = stripLabel(name, field);
  }
  return { answerKind: 'grounded', answer, ...completion };
}

/** Add optional completion to both standard and source-backed possibility
 * report schemas in one place for every model. */
export function withPossibilityCompletion(
  base: TaskResponderContract<GroundedRagAnswer>,
): TaskResponderContract<GroundedRagAnswer> {
  return {
    ...base,
    createMessages(input: TaskResponderInput) {
      const messages = base.createMessages(input);
      if (!requestsRoutedPossibilityReport(input)) return messages;
      return messages.map(message => {
        if (message.role !== 'user' || typeof message.content !== 'string')
          return message;
        const payload = JSON.parse(message.content);
        if (
          isObject(payload) &&
          isObject(payload.answerTemplate) &&
          typeof payload.answerTemplate.format === 'string'
        ) {
          payload.answerTemplate = {
            ...payload.answerTemplate,
            format:
              payload.answerTemplate.format +
              possibilityCompletionTemplateSuffix,
          };
          return { ...message, content: JSON.stringify(payload) };
        }
        return message;
      });
    },
    createResultSchema(input, jsonPrompt): JsonObject {
      const schema =
        base.createResultSchema?.(input, jsonPrompt) ?? base.resultSchema;
      if (
        !requestsRoutedPossibilityReport(input) ||
        !isObject(schema.properties)
      )
        return schema;
      return {
        ...schema,
        properties: {
          ...schema.properties,
          completion: possibilityCompletionField,
        },
      };
    },
  };
}
