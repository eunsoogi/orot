import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { isRecord } from './wireJson';

/** Claude structured outputs and strict tool use accept a JSON Schema subset.
 * https://platform.claude.com/docs/en/build-with-claude/structured-outputs
 * - "Array `minItems` (only values 0 and 1 supported)"
 * - "Not supported: Numerical constraints (such as `minimum`, `maximum`, `multipleOf`)",
 *   "String constraints (`minLength`, `maxLength`)", "Array constraints beyond
 *   `minItems` of 0 or 1", "`oneOf` (use `anyOf` instead)", "`additionalProperties`
 *   set to anything other than `false`".
 * - "If you use an unsupported feature, you'll receive a 400 error with details."
 * Like the official SDK helpers, this removes unsupported constraints, sets
 * `additionalProperties: false` on objects and keeps supported string formats. The
 * shared provider then validates every response against the caller's original schema,
 * so each removed constraint is still enforced locally. */
const removedKeywords = new Set([
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'patternProperties',
  'propertyNames',
  'prefixItems',
  'contains',
  'minContains',
  'maxContains',
]);

const supportedFormats = new Set([
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'uri',
  'ipv4',
  'ipv6',
  'uuid',
]);

/** Keywords whose values are themselves schemas or maps/lists of schemas. */
const schemaMaps = new Set(['properties', '$defs', 'definitions']);
const schemaLists = new Set(['anyOf', 'allOf', 'oneOf']);

function isObjectSchema(schema: Readonly<Record<string, unknown>>) {
  const type = schema.type;
  return (
    type === 'object' ||
    (Array.isArray(type) && type.includes('object')) ||
    isRecord(schema.properties)
  );
}

export function toAnthropicSchema(schema: JsonObject): JsonObject {
  return simplify(schema) as JsonObject;
}

function simplify(node: JsonValue): JsonValue {
  if (Array.isArray(node)) return node.map(simplify);
  if (!isRecord(node)) return node;
  const result: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(node) as [string, JsonValue][]) {
    if (removedKeywords.has(key)) continue;
    if (key === 'format') {
      if (typeof value === 'string' && supportedFormats.has(value))
        result.format = value;
      continue;
    }
    if (key === 'minItems') {
      // Only 0 or 1 are accepted; a larger minimum is narrowed to 1 and the
      // original count is enforced by local validation.
      if (typeof value === 'number') result.minItems = Math.min(value, 1);
      continue;
    }
    if (key === 'additionalProperties') continue;
    if (schemaMaps.has(key) && isRecord(value)) {
      result[key] = Object.fromEntries(
        Object.entries(value).map(([name, child]) => [
          name,
          simplify(child as JsonValue),
        ]),
      );
      continue;
    }
    if (schemaLists.has(key) && Array.isArray(value)) {
      result[key === 'oneOf' ? 'anyOf' : key] = value.map(simplify);
      continue;
    }
    if (key === 'items' || key === 'not') {
      result[key] = simplify(value);
      continue;
    }
    result[key] = value;
  }
  if (isObjectSchema(node)) result.additionalProperties = false;
  return result;
}

/** Strict tool use shares the structured-output grammar, and the structured-outputs
 * page limits a request to 20 strict tools; larger sets are sent without `strict`. */
export const anthropicStrictToolLimit = 20;
