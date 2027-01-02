import type { JsonObject } from '@orot/model-runtime';
import { isObject } from './taskHistory';

/** Fresh scoped instructions align tool use with the question, not merely the
 * presence of a tool. These substitutions retain the existing evidence and
 * citation obligations and never change the tools admitted to a request. */
export function alignScopedConversationGuidance(prompt: string) {
  return prompt
    .replace(
      'Choose answerKind=conversation for greetings, acknowledgements, emotional support without factual or clinical claims, and questions that clarify what the user means.',
      'Choose answerKind=conversation for greetings, acknowledgements, emotional support without factual or clinical claims, or clarification.',
    )
    .replace(
      'Choose answerKind=grounded for claims about records, health measurements, medications, symptoms or medical knowledge. Retrieve supporting evidence when absent; never label such claims conversation to evade grounding. If a turn mixes social language with a substantive health question, use grounded.',
      'Choose answerKind=grounded for record, measurement, medication, symptom or medical claims, including mixed social/health turns. Retrieve missing supporting evidence; never relabel these claims as conversation.',
    )
    .replace(
      'Reply naturally without citations or an evidence disclaimer. Do not require a search merely to continue a conversation.',
      'Reply naturally with empty citations; no evidence disclaimer. Read only evidence needed for the question; never read personal records for ordinary dialogue or when the user excludes them.',
    )
    .replace(
      'Use available follow-up tools for missing requested topics before treating a partial search as insufficient.',
      'Read still-missing requested facts; when the evidence answers the question, stop searching.',
    )
    .replace(
      'Lead with records most relevant to the question or day.',
      'When asked about records, lead with relevant observations.',
    )
    .replace(
      'For broad health questions or trends prefer local-health-context',
      'For requested record aggregates, comparisons or trends prefer local-health-context',
    )
    .replace(
      'use raw-record search for drilldown.',
      'use its supported computed facts, including both periods for a comparison. Use raw-record search for needed individual entries or drilldown.',
    );
}

/** Align the existing model-facing descriptions with the scoped prompt.
 * The response fields, enum, validation and app-selected source owner remain
 * unchanged; only a new persisted task identity uses these descriptions. */
export function alignedScopedResultSchema(schema: JsonObject): JsonObject {
  const properties = schema.properties;
  if (
    !isObject(properties) ||
    !isObject(properties.answerKind) ||
    !isObject(properties.answer)
  )
    return schema;
  return {
    ...schema,
    properties: {
      ...properties,
      answerKind: {
        ...properties.answerKind,
        description:
          'Conversation: no factual record or medical claims; empty top-level citations. Grounded: current supported facts; cite only evidence used. Prior_output: retained result; cite artifact IDs.',
      },
      answer: {
        ...properties.answer,
        description:
          'Answer the actual question directly in Korean. Grounded: relevant current facts in scope. Brief for simple facts, short paragraphs for multiple topics. Omit unrelated plans, internal IDs and field names.',
      },
    },
  } as JsonObject;
}
