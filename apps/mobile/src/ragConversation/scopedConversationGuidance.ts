import type { JsonObject } from '@orot/model-runtime';
import { isObject } from './taskHistory';

/** Fresh scoped instructions align tool use with the question, not merely the
 * presence of a tool. These substitutions retain the existing evidence and
 * citation obligations and never change the tools admitted to a request. */
export function alignScopedConversationGuidance(prompt: string) {
  return prompt
    .replace(
      'Reply naturally without citations or an evidence disclaimer. Do not require a search merely to continue a conversation.',
      'Reply naturally with empty citations and no evidence disclaimer. Read evidence only to answer the question; never read personal records for ordinary dialogue or when the user excludes them.',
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
          'Conversation: ordinary dialogue without factual record or medical claims, with empty top-level citations. Grounded: facts supported by current evidence; cite only evidence used. Prior_output: show a retained generated result and cite its artifact IDs.',
      },
      answer: {
        ...properties.answer,
        description:
          'Answer the actual question directly in Korean. For grounded answers use relevant current facts in their actual scope. Simple facts may need one sentence; multiple topics may need short paragraphs. Omit unrelated plans, internal IDs and field names.',
      },
    },
  } as JsonObject;
}
