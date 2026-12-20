import type {
  EvidenceReference,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { stableEvidenceReference } from '../aiFeatures/integration/stableEvidenceReference';
import { isObject } from './taskHistory';

export const supportingEvidenceRule =
  'For a grounded report, put the same unique used evidence IDs in value.supportingEvidenceIds and in outer citations. Keep all five answer bodies free of evidence IDs.';
export const invalidSupportingEvidence =
  'The report supporting evidence did not match its current bound citations.';

/** Provider-neutral grounded branch only. Conversation/refusal/prior output
 * keep their stock plain representation and no report reference slot. */
export function addOwnedPossibilityReferences(schema: JsonObject): JsonObject {
  if (!Array.isArray(schema.anyOf)) return schema;
  return {
    ...schema,
    anyOf: schema.anyOf.map(branch => {
      if (!isObject(branch) || !isObject(branch.properties)) return branch;
      const properties = branch.properties as JsonObject;
      const kind = properties.answerKind;
      const required = branch.required;
      if (
        !isObject(kind) ||
        !Array.isArray(kind.enum) ||
        kind.enum.length !== 1 ||
        kind.enum[0] !== 'grounded' ||
        !Array.isArray(required) ||
        !properties.answer
      )
        return branch;
      const { answer, ...withoutAnswer } = properties;
      return {
        ...branch,
        required: [...required, 'supportingEvidenceIds'],
        properties: {
          ...withoutAnswer,
          supportingEvidenceIds: {
            type: 'array',
            minItems: 1,
            items: { type: 'string', minLength: 1 },
            uniqueItems: true,
            description:
              'Same unique used evidence IDs as outer citations. Never write them in the report bodies.',
          },
          answer,
        },
      };
    }),
  };
}

export function checkOwnedPossibilityReferences(
  value: JsonValue,
  input: TaskResponderInput,
  citations: readonly EvidenceReference[] | undefined,
): { value: JsonValue } | undefined {
  if (!isObject(value) || value.answerKind !== 'grounded') return { value };
  const ids = value.supportingEvidenceIds;
  if (
    !Object.hasOwn(value, 'supportingEvidenceIds') ||
    !Array.isArray(ids) ||
    !citations?.length ||
    ids.length !== citations.length ||
    ids.some(id => typeof id !== 'string' || !id)
  )
    return;
  const wanted = new Set(ids);
  if (wanted.size !== ids.length) return;
  for (const citation of citations) {
    if (
      !wanted.delete(citation.evidenceId) ||
      citation.sourceKind !== 'personal_record'
    )
      return;
    const matches = input.evidence.items.filter(
      item => item.evidenceId === citation.evidenceId,
    );
    if (
      matches.length !== 1 ||
      stableEvidenceReference(matches[0]!) !== stableEvidenceReference(citation)
    )
      return;
  }
  const report = { ...(value as JsonObject) };
  delete report.supportingEvidenceIds;
  // Only the independently bound metadata travels via the existing outer
  // citation path. Every human-readable field passes untouched into validation.
  return { value: report };
}
