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
  const answerKind = properties.answerKind as JsonObject;
  const branch = (
    title: string,
    kinds: string[],
    answer: JsonObject,
  ): JsonObject => ({
    ...schema,
    title,
    properties: {
      ...properties,
      answerKind: { ...answerKind, enum: kinds },
      answer,
    },
  });
  return {
    anyOf: [
      branch('GroundedReport', ['grounded'], report as JsonObject),
      branch(
        'PlainReply',
        ['conversation', 'prior_output'],
        plain as JsonObject,
      ),
    ],
  };
}
