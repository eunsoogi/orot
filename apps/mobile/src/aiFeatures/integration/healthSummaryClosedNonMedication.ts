import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, LanguageModelMessage } from '@orot/model-runtime';
import { stableJson } from './evidenceUtils';
import { isObject } from '../../ragConversation/taskHistory';

const json = (value: unknown): value is JsonObject => isObject(value);
const prefix = 'health_context: ';

/** A one-topic closed writer still owns the complete batch even when the
 * runtime does not assign a resultPartition. Its validated read and coverage
 * remain in the workflow, not repeated in this selector prompt. */
export function wholeQuantitySummarySource(
  input: TaskResponderInput,
  owns: (item: EvidenceItem) => boolean,
) {
  const [item] = input.evidence.items;
  const [coverage] = input.evidence.coverage;
  if (
    !item ||
    input.evidence.items.length !== 1 ||
    item.sourceKind !== 'personal_record' ||
    input.resultPartition ||
    input.research?.canRequestEvidence !== false ||
    input.evidence.conflicts.length ||
    input.evidence.coverage.length !== 1 ||
    coverage?.sourceKind !== 'personal_record' ||
    coverage.unavailable ||
    coverage.truncated ||
    coverage.gaps.length ||
    coverage.returnedCount !== 1 ||
    coverage.searchedSourceIds.length !== 1 ||
    coverage.searchedSourceIds[0] !== item.sourceId ||
    !item.content.startsWith(prefix) ||
    !owns(item)
  )
    return;
  try {
    const topic: unknown = JSON.parse(item.content.slice(prefix.length));
    if (
      json(topic) &&
      (topic.topic === 'measurements' || topic.topic === 'activity') &&
      json(topic.period) &&
      Array.isArray(topic.limitations) &&
      Array.isArray(topic.quantities) &&
      topic.quantities.length &&
      !Object.hasOwn(topic, 'doseHistory')
    )
      return { id: item.evidenceId, topic: topic.topic };
  } catch {
    // Noncanonical input always keeps the ordinary writer.
  }
}

type QuantitySource = NonNullable<
  ReturnType<typeof wholeQuantitySummarySource>
>;

function wholeQuantitySelector(schema: JsonObject, source: QuantitySource) {
  const properties = schema.properties;
  if (
    !json(properties) ||
    Object.keys(properties).some(
      key => key !== 'recordSummaries' && key !== 'coverageNotes',
    )
  )
    return;
  const record = properties.recordSummaries;
  if (
    !json(record) ||
    !json(record.properties) ||
    Object.keys(record.properties).length !== 1
  )
    return;
  const selector = record.properties[source.id];
  if (
    !json(selector) ||
    !json(selector.properties) ||
    !Object.keys(selector.properties).length ||
    !Object.entries(selector.properties).every(
      ([key, field]) =>
        /^q\d+$/u.test(key) &&
        json(field) &&
        field.type === 'string' &&
        Array.isArray(field.enum) &&
        field.enum.length > 0 &&
        field.enum.every(value => typeof value === 'string'),
    )
  )
    return;
  return { properties, record, selector, fields: selector.properties };
}

export function compactWholeQuantitySchema(
  schema: JsonObject,
  source: QuantitySource,
): JsonObject {
  const selection = wholeQuantitySelector(schema, source);
  if (!selection) return schema;
  const { properties, record, selector, fields } = selection;
  const note = properties.coverageNotes;
  return {
    ...schema,
    properties: {
      ...properties,
      ...(json(note)
        ? {
            coverageNotes: {
              ...note,
              description:
                'Optional verified supplied-set limit, never app-wide absence.',
            },
          }
        : {}),
      recordSummaries: {
        ...record,
        properties: {
          [source.id]: {
            ...selector,
            properties: Object.fromEntries(
              Object.entries(fields).map(([key, field]) => {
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

export function compactWholeQuantityMessages(
  messages: readonly LanguageModelMessage[],
  input: TaskResponderInput,
  schema: JsonObject,
  source: QuantitySource,
): readonly LanguageModelMessage[] {
  const selection = wholeQuantitySelector(schema, source);
  if (!selection || messages.length !== 1) return messages;
  const [message] = messages;
  if (message?.role !== 'user' || typeof message.content !== 'string')
    return messages;
  try {
    const body: unknown = JSON.parse(message.content);
    if (
      !json(body) ||
      body.request !== input.request ||
      !Array.isArray(body.records) ||
      body.records.length !== 1 ||
      stableJson(body.coverage) !== stableJson(input.evidence.coverage)
    )
      return messages;
    const [record] = body.records;
    if (
      !json(record) ||
      record.evidenceId !== source.id ||
      !json(record.content)
    )
      return messages;
    const { content } = record;
    if (
      content.topic !== source.topic ||
      !Array.isArray(content.quantities) ||
      !Object.keys(selection.fields).every(
        key =>
          Array.isArray(content.quantities) &&
          Array.isArray(content.quantities[Number(key.slice(1))]),
      )
    )
      return messages;
    const facts = { ...body };
    delete facts.coverage;
    // Display uses the exact authorized period's zone, not the device fallback.
    delete facts.displayTimeZone;
    const rows = content.quantities;
    const columns = body.quantityFields;
    if (
      Array.isArray(columns) &&
      columns.every(key => typeof key === 'string') &&
      Array.isArray(rows) &&
      rows.every(row => Array.isArray(row) && row.length === columns.length)
    ) {
      const used = columns
        .map((_, i) => i)
        .filter(i => rows.some(row => (row as unknown[])[i] !== null));
      if (used.length < columns.length) {
        facts.quantityFields = used.map(i => columns[i]!);
        facts.records = [
          {
            ...record,
            content: {
              ...content,
              quantities: rows.map(row =>
                used.map(
                  i => (row as import('@orot/model-runtime').JsonValue[])[i]!,
                ),
              ),
            },
          },
        ];
      }
      const comparison = columns.indexOf('comparison');
      if (comparison >= 0 && !used.includes(comparison))
        delete facts.comparisonFields;
    }
    // The app uses original quantities/units/times and clinician-safe rendering.
    return [
      {
        ...message,
        content: JSON.stringify({
          ...facts,
          recordIndexes:
            'qN=quantities[N]; cells use quantityFields/comparisonFields, indexes use periods/limitations, all zero-based. Missing columns/null=unknown.',
        }),
      },
    ];
  } catch {
    return messages;
  }
}
