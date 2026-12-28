import type { JsonObject } from '@orot/model-runtime';
import { isObject } from './taskHistory';

/** Couple answer kind and body in the service schema. The local validator still
 * controls exact citations, clinical claims, and whether a plain reply is valid. */
export function discriminatePossibilityAnswer(schema: JsonObject): JsonObject {
  const properties = schema.properties;
  if (
    !isObject(properties) ||
    'literature' in properties ||
    'localClaims' in properties ||
    !isObject(properties.answerKind) ||
    !isObject(properties.answer) ||
    !Array.isArray(properties.answer.anyOf) ||
    properties.answer.anyOf.length !== 2
  )
    return schema;
  const [plain, report] = properties.answer.anyOf;
  if (
    !isObject(plain) ||
    plain.type !== 'string' ||
    !isObject(report) ||
    report.type !== 'object'
  )
    return schema;
  const { description, ...kindSchema } = properties.answerKind as JsonObject;
  // The plain branch cannot make current factual claims. Keep its guidance
  // specific to clarification, refusal and retained output.
  const plainReply = {
    ...plain,
    description: 'Clarification, refusal or identified prior output only.',
  } as JsonObject;
  const plainProperties = { ...properties };
  delete plainProperties.completion;
  const branch = (
    title: string,
    kinds: string[],
    answer: JsonObject,
    fields: JsonObject,
  ): JsonObject => ({
    ...schema,
    title,
    properties: {
      ...fields,
      answerKind: { ...kindSchema, enum: kinds },
      answer,
    },
  });
  return {
    ...(typeof description === 'string' ? { description } : {}),
    anyOf: [
      branch('GroundedReport', ['grounded'], report as JsonObject, properties),
      branch(
        'PlainReply',
        ['conversation', 'prior_output'],
        plainReply,
        plainProperties as JsonObject,
      ),
    ],
  };
}
