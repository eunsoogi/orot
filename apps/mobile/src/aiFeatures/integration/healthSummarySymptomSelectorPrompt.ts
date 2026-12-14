export { compactOwnedSummaryFacts } from './healthSummaryCompactSelectionFacts';
import type { TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, LanguageModelMessage } from '@orot/model-runtime';

const prefix = 'health_context: ';
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function symptomsOnlySelector(schema: JsonObject, evidenceId: string): boolean {
  if (
    !object(schema.properties) ||
    Object.hasOwn(schema.properties, 'sections')
  )
    return false;
  const summaries = schema.properties.recordSummaries;
  const fields = object(summaries) ? summaries.properties : undefined;
  const field = object(fields) ? fields[evidenceId] : undefined;
  if (
    !object(field) ||
    !Array.isArray(field.required) ||
    field.required.length !== 1 ||
    field.required[0] !== 'symptoms' ||
    !object(field.properties) ||
    Object.keys(field.properties).length !== 1
  )
    return false;
  const choice = field.properties.symptoms;
  return (
    object(choice) &&
    Array.isArray(choice.enum) &&
    choice.enum.length === 1 &&
    choice.enum[0] === 'recent_entries'
  );
}

function metadata(
  record: Record<string, unknown>,
  input: TaskResponderInput,
  schema: JsonObject,
) {
  const { evidenceId, content } = record;
  if (
    typeof evidenceId !== 'string' ||
    typeof content !== 'string' ||
    !content.startsWith(prefix) ||
    !symptomsOnlySelector(schema, evidenceId)
  )
    return record;
  const original = input.evidence.items.find(
    item => item.evidenceId === evidenceId,
  );
  if (
    !original ||
    original.sourceKind !== 'personal_record' ||
    record.sourceKind !== original.sourceKind ||
    content !== original.content
  )
    return record;
  const source: unknown = JSON.parse(content.slice(prefix.length));
  if (
    !object(source) ||
    source.topic !== 'symptoms' ||
    !object(source.symptoms) ||
    typeof source.symptoms.entryCount !== 'number' ||
    !Number.isSafeInteger(source.symptoms.entryCount) ||
    source.symptoms.entryCount <= 0 ||
    !Array.isArray(source.symptoms.latest) ||
    !source.symptoms.latest.every(
      entry =>
        object(entry) &&
        typeof entry.description === 'string' &&
        typeof entry.effectiveAt === 'string' &&
        Number.isFinite(Date.parse(entry.effectiveAt)),
    )
  )
    return record;
  const { latest, ...counts } = source.symptoms;
  return {
    ...record,
    content:
      prefix +
      JSON.stringify({
        ...source,
        symptoms: {
          ...counts,
          recentEntryTimes: latest.map(entry => entry.effectiveAt),
          descriptions:
            'App-rendered from the original source on required recent_entries selection; do not infer their text.',
        },
      }),
  };
}

/** The existing typed selector cannot generate any prose for this source. Give
 * it the exact dated metadata and citation; keep complete descriptions on the
 * immutable evidence batch for app-authored rendering and validation. */
export function deferBoundSymptomDescriptions(
  messages: readonly LanguageModelMessage[],
  input: TaskResponderInput,
  schema: JsonObject,
): readonly LanguageModelMessage[] {
  return messages.map(message => {
    if (message.role !== 'user' || typeof message.content !== 'string')
      return message;
    try {
      const body: unknown = JSON.parse(message.content);
      if (!object(body) || !Array.isArray(body.records)) return message;
      const records = body.records.map(record =>
        object(record) ? metadata(record, input, schema) : record,
      );
      return records.every(
        (record, i) => record === (body.records as unknown[])[i],
      )
        ? message
        : { ...message, content: JSON.stringify({ ...body, records }) };
    } catch {
      return message;
    }
  });
}
