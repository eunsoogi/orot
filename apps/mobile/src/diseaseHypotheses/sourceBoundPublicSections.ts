import type { JsonObject, JsonValue } from '@orot/model-runtime';
import type { TaskResponderInput } from '@orot/agent-runtime';

/**
 * Public medical sources that share one generation with bound personal
 * records. This happens when a provider does not split final results by
 * source kind. Personal values stay app-bound; only these public explanations
 * are model prose, and each such section may cite public sources only, so
 * a prose section can never carry an unbound personal value.
 */
export function sourceBoundPublicIds(input: TaskResponderInput): string[] {
  if (input.resultPartition) return [];
  return input.evidence.items
    .filter(item => item.sourceKind === 'external_medical')
    .map(item => item.evidenceId);
}

/** The wrapped task's own section schema, described for public sources only. */
export function publicSectionsSchema(base: JsonObject): JsonObject {
  const sections = (base.properties as JsonObject).sections as JsonObject;
  return {
    ...sections,
    description:
      'Short Korean explanations of relevant public medical context only. Each section cites public sources only, never personal records or documents.',
  };
}

/** Returns the model's public sections when every citation is public, an empty
 * list when none were written, and `undefined` for anything else. */
export function publicSections(
  value: unknown,
  publicIds: readonly string[],
): JsonValue[] | undefined {
  if (value === undefined) return [];
  if (!publicIds.length || !Array.isArray(value)) return;
  for (const section of value) {
    if (!section || typeof section !== 'object' || Array.isArray(section))
      return;
    const record = section as Record<string, unknown>;
    const cited = [record.supportingEvidence, record.contraryEvidence ?? []];
    if (
      !Array.isArray(cited[0]) ||
      !cited[0].length ||
      !cited.every(
        ids =>
          Array.isArray(ids) &&
          ids.every(id => typeof id === 'string' && publicIds.includes(id)),
      )
    )
      return;
  }
  return value as JsonValue[];
}
