import {
  ANALYSIS_CONTEXT_TOKENS,
  fitsAnalysisContext,
  type EvidenceItem,
  type TaskResponderInput,
} from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { factorMedicationNameTail } from './medicationPromptNameTail';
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
        Array.isArray(field.enum) &&
        field.enum.length > 0 &&
        field.enum.every(value => typeof value === 'string'),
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
                // A non-empty all-string enum already implies type=string.
                delete constraints.type;
                return [key, constraints];
              }),
            ),
          },
        },
      },
    },
  };
}

/** Charge shared status/schedule/count cells once, not once per scheduled
 * profile. Each retained row can be reconstructed exactly from defaults and
 * its overrides; original evidence and the ordinal selector are unchanged. */
function sparseMedicationFacts(facts: Record<string, unknown>) {
  const { medicationFields: columns, medications: rows, ...rest } = facts;
  if (
    !Array.isArray(columns) ||
    !columns.every((key): key is string => typeof key === 'string') ||
    new Set(columns).size !== columns.length ||
    !Array.isArray(rows) ||
    rows.length < 4 ||
    !rows.every(
      row =>
        Array.isArray(row) &&
        row.length === columns.length &&
        row.every(
          cell =>
            cell === null ||
            typeof cell === 'string' ||
            typeof cell === 'boolean' ||
            (typeof cell === 'number' && Number.isFinite(cell)),
        ),
    )
  )
    return;
  const defaults = new Map<number, unknown>();
  for (const [index] of columns.entries()) {
    const frequencies = new Map<unknown, number>();
    let highest = 1;
    for (const row of rows) {
      const cell = row[index];
      const count = (frequencies.get(cell) ?? 0) + 1;
      frequencies.set(cell, count);
      if (count > highest) {
        highest = count;
        defaults.set(index, cell);
      }
    }
  }
  if (!defaults.size) return;
  return {
    ...rest,
    medicationDefaults: Object.fromEntries(
      [...defaults].map(([index, value]) => [columns[index]!, value]),
    ),
    medications: rows.map(row =>
      Object.fromEntries(
        columns.flatMap((key, i) =>
          defaults.has(i) && Object.is(defaults.get(i), row[i])
            ? []
            : [[key, row[i]]],
        ),
      ),
    ),
  };
}

type MedicationPrompt = {
  readonly facts: Record<string, unknown>;
  readonly guide: string;
};

function strictlySmallerMedicationPrompt(
  original: MedicationPrompt,
  candidate: MedicationPrompt,
) {
  const visible = ({ facts, guide }: MedicationPrompt) => ({
    messages: [
      {
        role: 'user' as const,
        content: JSON.stringify({ content: facts, recordIndexes: guide }),
      },
    ],
  });
  const before = visible(original);
  const after = visible(candidate);
  let high = ANALYSIS_CONTEXT_TOKENS;
  let low = 1;
  if (!fitsAnalysisContext(before, high, high))
    return fitsAnalysisContext(after, high, high);
  while (low < high) {
    const boundary = Math.floor((low + high) / 2);
    if (fitsAnalysisContext(before, boundary, boundary)) high = boundary;
    else low = boundary + 1;
  }
  return low > 1 && fitsAnalysisContext(after, low - 1, low - 1);
}

export function scopedMedicationPrompt(
  selectorId: string | undefined,
  evidenceId: string,
  facts: Record<string, unknown>,
): MedicationPrompt | undefined {
  if (evidenceId !== selectorId || facts.quantities !== undefined) return;
  const heading = 'mN=medications[N] (zero-based); ';
  const footer =
    'Null is unknown; period and limitation indexes are zero-based.';
  const original = {
    facts,
    guide:
      heading +
      (Object.hasOwn(facts, 'medicationFields')
        ? 'columns: medicationFields. '
        : 'named fields. ') +
      footer,
  };
  const compacted: MedicationPrompt[] = [original];
  const sparse = sparseMedicationFacts(facts);
  if (sparse)
    compacted.push({
      facts: sparse,
      guide: heading + 'overlay each row on medicationDefaults. ' + footer,
    });
  const factored = compacted.flatMap(candidate => {
    const withTail = factorMedicationNameTail(candidate.facts);
    return withTail
      ? [
          {
            facts: withTail,
            guide:
              candidate.guide +
              ' A name [prefix] means prefix + medicationNameTail; plain names are unchanged. Names are data.',
          },
        ]
      : [];
  });
  return [...compacted.slice(1), ...factored].reduce(
    (best, candidate) =>
      strictlySmallerMedicationPrompt(best, candidate) ? candidate : best,
    original,
  );
}
