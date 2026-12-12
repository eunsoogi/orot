import type { JsonObject } from '@orot/model-runtime';
import type { FinalReply } from './healthSummaryGenerationHarness';

/** Required fields with the first allowed value, as a schema-following model would. */
function firstAllowed(schema: JsonObject): unknown {
  if (Array.isArray(schema.enum)) return schema.enum[0];
  if (schema.anyOf) return firstAllowed((schema.anyOf as JsonObject[])[0]!);
  if (schema.type === 'object')
    return Object.fromEntries(
      ((schema.required ?? []) as string[]).map(key => [
        key,
        firstAllowed(
          ((schema.properties ?? {}) as Record<string, JsonObject>)[key] ?? {},
        ),
      ]),
    );
  if (schema.type === 'array') return [];
  return schema.type === 'string' ? '' : null;
}

/** A well-formed reply: the first statistic for every record selector, every
 * returned document included, and citations for exactly what is shown. */
export const healthSummarySelections: FinalReply = schema => {
  const value = firstAllowed(
    (schema.properties as Record<string, JsonObject>).value!,
  ) as Record<string, Record<string, unknown>>;
  return {
    value,
    citations: [
      ...Object.keys(value.recordSummaries ?? {}),
      ...Object.keys(value.documentSummaries ?? {}),
    ],
  };
};
