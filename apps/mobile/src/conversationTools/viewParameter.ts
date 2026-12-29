import type { JsonObject, JsonValue } from '@orot/model-runtime';

/** The `view` choices this request adds to a tool, and what they return. The
 * tool keeps its shared description. */
export function viewParameter(
  views: readonly JsonValue[],
  meaning: string,
  prior?: JsonValue,
): JsonObject {
  const earlier =
    prior &&
    typeof prior === 'object' &&
    'description' in prior &&
    typeof prior.description === 'string'
      ? prior.description + ' '
      : '';
  return {
    type: 'string',
    enum: [...views],
    description: earlier + meaning,
  };
}
