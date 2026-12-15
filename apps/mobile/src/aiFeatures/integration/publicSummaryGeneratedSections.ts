import type { TaskResponderInput } from '@orot/agent-runtime';
import type {
  JsonObject,
  JsonValue,
  LanguageModelMessage,
} from '@orot/model-runtime';
import { stableJson } from './evidenceUtils';
import { isObject } from '../../ragConversation/taskHistory';

const object = (v: unknown): v is JsonObject => isObject(v);

function generatedAndPublic(input: TaskResponderInput) {
  const publicIds: string[] = [];
  const generatedIds: string[] = [];
  for (const source of input.evidence.items) {
    if (source.sourceKind === 'generated_artifact')
      generatedIds.push(source.evidenceId);
    else if (source.sourceKind === 'external_medical')
      publicIds.push(source.evidenceId);
    else return;
  }
  const ids = [...publicIds, ...generatedIds];
  if (
    !publicIds.length ||
    !generatedIds.length ||
    new Set(ids).size !== ids.length
  )
    return;
  return [publicIds, generatedIds];
}

function branchWithoutEnum(branch: JsonValue) {
  if (!object(branch) || !object(branch.properties)) return;
  const property = branch.properties.supportingEvidence;
  if (
    !object(property) ||
    property.type !== 'array' ||
    property.minItems !== 1 ||
    property.maxItems !== 1 ||
    !object(property.items)
  )
    return;
  const { enum: ids, ...item } = property.items;
  if (
    item.type !== 'string' ||
    !Array.isArray(ids) ||
    !ids.length ||
    !ids.every((id): id is string => typeof id === 'string')
  )
    return;
  const contrary = branch.properties.contraryEvidence;
  if (
    !object(contrary) ||
    contrary.type !== 'array' ||
    contrary.maxItems !== 0 ||
    !object(contrary.items)
  )
    return;
  const { enum: impossibleIds, ...impossibleItem } = contrary.items;
  if (
    !Array.isArray(impossibleIds) ||
    stableJson(impossibleIds) !== stableJson(ids)
  )
    return;
  // A title here names the original source branch for model guidance only.
  const body = { ...branch };
  delete body.title;
  const shape = {
    ...body,
    properties: {
      ...branch.properties,
      supportingEvidence: { ...property, items: item },
      // An item in a maxItems=0 array is unreachable in either branch.
      contraryEvidence: { ...contrary, items: impossibleItem },
    },
  };
  return { ids, shape, item };
}

export function hasGeneratedPublicSectionSources(
  input: TaskResponderInput,
): boolean {
  return generatedAndPublic(input) !== undefined;
}

/** Every original branch accepts one article/artifact ID and is otherwise
 * byte-identical. A single union enum describes exactly the same values. */
export function factorGeneratedPublicSections(
  schema: JsonObject,
  input: TaskResponderInput,
): JsonObject {
  const expected = generatedAndPublic(input);
  const properties = schema.properties;
  if (
    !expected ||
    !object(properties) ||
    !object(properties.sections) ||
    !object(properties.sections.items)
  )
    return schema;
  const section = properties.sections;
  const items = section.items as JsonObject;
  if (
    Object.keys(items).length !== 1 ||
    !Array.isArray(items.anyOf) ||
    items.anyOf.length !== expected.length
  )
    return schema;
  const [first, second] = items.anyOf.map(branchWithoutEnum);
  if (!first || !second || stableJson(first.shape) !== stableJson(second.shape))
    return schema;
  const matches = (ids: string[], wanted: string[]) =>
    ids.length === wanted.length &&
    new Set(ids).size === ids.length &&
    ids.every(id => wanted.includes(id));
  if (!(
    (matches(first.ids, expected[0]!) && matches(second.ids, expected[1]!)) ||
    (matches(second.ids, expected[0]!) && matches(first.ids, expected[1]!))
  ))
    return schema;
  return {
    ...schema,
    properties: {
      ...properties,
      sections: {
        ...section,
        items: {
          ...first.shape,
          properties: {
            ...first.shape.properties,
            supportingEvidence: {
              ...first.shape.properties.supportingEvidence,
              items: { ...first.item, enum: [...first.ids, ...second.ids] },
            },
          },
        },
      },
    },
  };
}

/** The bounded system prompt already gives the same output policy. Keep
 * every record field, exact source ID, unmodified coverage and tool receipt. */
export function compactGeneratedPublicMessages(
  messages: readonly LanguageModelMessage[],
  input: TaskResponderInput,
): readonly LanguageModelMessage[] {
  if (!generatedAndPublic(input)) return messages;
  return messages.map(message => {
    if (message.role !== 'user' || typeof message.content !== 'string')
      return message;
    try {
      const body: unknown = JSON.parse(message.content);
      if (
        !object(body) ||
        !Array.isArray(body.records) ||
        typeof body.outputInstructions !== 'string' ||
        !body.outputInstructions.startsWith(
          'Write section titles, summaries, uncertaintyNotes and missingData in Korean.',
        )
      )
        return message;
      return {
        ...message,
        content: JSON.stringify({
          ...body,
          outputInstructions:
            'Korean prose. Earlier AI output is not a verified observation. One matching source kind per section; top-level citations equal used IDs.',
        }),
      };
    } catch {
      return message;
    }
  });
}
