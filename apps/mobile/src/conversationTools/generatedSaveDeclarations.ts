import {
  conversationToolDescriptions,
  type ConversationToolId,
} from './conversationToolDeclarations';

/**
 * The five saves of a stored Conversation original (#3941): the text actions,
 * the Live registration and the native attestation generator read the same
 * entries, in the order of `conversationToolDeclarations`. This module imports
 * only the shared descriptions, so the generator can load it. The model names only an opaque
 * target; the app picks the original from its own stored records.
 */
const target = <
  const Name extends ConversationToolId,
  const Target extends string,
>(
  name: Name,
  opaque: Target,
) => ({
  name,
  description: conversationToolDescriptions[name],
  parameters: {
    type: 'object' as const,
    properties: {
      target: { type: 'string' as const, enum: [opaque] as [Target] },
    },
    required: ['target'] as ['target'],
    additionalProperties: false as const,
  },
});

export const generatedSaveDeclarations = Object.freeze([
  target('remember-conversation-answer', 'previous_completed_answer'),
  target('remember-daily-report', 'preceding_daily_report'),
  target('remember-possibilities-report', 'preceding_possibilities_report'),
  target('remember-health-summary', 'preceding_health_summary'),
  target('remember-visit-questions', 'preceding_visit_questions'),
]);

export type GeneratedSaveToolId =
  (typeof generatedSaveDeclarations)[number]['name'];

export function generatedSaveDeclaration(id: string) {
  return generatedSaveDeclarations.find(item => item.name === id);
}

/** Accept exactly the declared opaque target and nothing beside it. */
export function acceptsGeneratedSaveTarget(id: string, value: unknown) {
  const declared = generatedSaveDeclaration(id);
  return Boolean(
    declared &&
    value &&
    typeof value === 'object' &&
    Object.keys(value).length === 1 &&
    'target' in value &&
    value.target === declared.parameters.properties.target.enum[0],
  );
}
