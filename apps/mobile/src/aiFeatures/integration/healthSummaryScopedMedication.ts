import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { isObject } from '../../ragConversation/taskHistory';

const jsonObject = (value: JsonValue | undefined): value is JsonObject =>
  isObject(value);

/** Only the private bounded writer that owns the one medication source needs
 * the compact option. All fields and enum values still use the shared contract. */
export function scopedMedicationSelector(
  input: TaskResponderInput,
  owns: (item: EvidenceItem) => boolean,
): EvidenceItem | undefined {
  const [item] = input.evidence.items;
  if (
    !item ||
    input.evidence.items.length !== 1 ||
    input.resultPartition?.sourceKind !== 'personal_record' ||
    input.research?.canRequestEvidence !== false ||
    item.sourceKind !== 'personal_record' ||
    !item.content.startsWith('health_context: ') ||
    !owns(item)
  )
    return;
  try {
    const source: unknown = JSON.parse(
      item.content.slice('health_context: '.length),
    );
    if (isObject(source) && source.topic === 'medications') return item;
  } catch {
    // Invalid source shapes retain the ordinary schema and validation.
  }
}

export function compactScopedMedicationSchema(
  schema: JsonObject,
  id: string,
): JsonObject {
  const properties = schema.properties;
  if (
    !jsonObject(properties) ||
    properties.sections ||
    properties.documentSummaries
  )
    return schema;
  const records = properties.recordSummaries;
  if (!jsonObject(records) || !jsonObject(records.properties)) return schema;
  const selector = records.properties[id];
  if (!jsonObject(selector) || !jsonObject(selector.properties)) return schema;
  if (
    !Object.entries(selector.properties).every(
      ([key, field]) =>
        /^m\d+$/u.test(key) &&
        isObject(field) &&
        field.type === 'string' &&
        Array.isArray(field.enum),
    )
  )
    return schema;
  return {
    ...schema,
    properties: {
      ...properties,
      recordSummaries: {
        ...records,
        properties: {
          ...records.properties,
          [id]: {
            ...selector,
            properties: Object.fromEntries(
              Object.entries(selector.properties).map(([key, field]) => {
                const constraints = { ...(field as JsonObject) };
                delete constraints.description;
                return [key, constraints];
              }),
            ),
          },
        },
      },
    },
  };
}

export function medicationSelectionGuide(
  selectorId: string | undefined,
  evidenceId: string,
  facts: Record<string, unknown>,
): string | undefined {
  if (evidenceId !== selectorId || facts.quantities !== undefined) return;
  return (
    'mN=medications[N] (zero-based); ' +
    (Object.hasOwn(facts, 'medicationFields')
      ? 'columns: medicationFields. '
      : 'named fields. ') +
    'Null is unknown; period and limitation indexes are zero-based.'
  );
}
