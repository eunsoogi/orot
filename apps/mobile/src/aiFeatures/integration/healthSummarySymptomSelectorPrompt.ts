import { sourceBoundDocument } from '../../diseaseHypotheses/sourceBoundDocumentSections';
import type { EvidenceItem } from '@orot/agent-runtime';
import { hasScopedSummaryCoverage } from './scopedSummaryPartition';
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

/** Legacy-width health must establish the exact requested period before documents. */
export function legacyHealthSummaryLookupMessages({
  request,
}: Pick<TaskResponderInput, 'request'>): readonly LanguageModelMessage[] {
  return [
    {
      role: 'system',
      content:
        'Call local-health-context first to establish the summary period and read the requested local health topics. Use a zoned period only when requested; otherwise omit bounds. Do not write an answer or search external sources.',
    },
    { role: 'user', content: request },
  ];
}

export function scopedSummarySources(
  input: TaskResponderInput,
  properties: unknown,
  owns: (item: EvidenceItem) => boolean,
  ownsDocument?: (item: EvidenceItem) => boolean,
  compact = false,
): readonly LanguageModelMessage[] | undefined {
  if (
    !object(properties) ||
    !properties.recordSummaries ||
    properties.sections ||
    !input.evidence.items.length ||
    input.evidence.items.some(item => !owns(item)) ||
    input.evidence.conflicts.length ||
    !hasScopedSummaryCoverage(input, ownsDocument)
  )
    return;
  const completedSources = input.evidence.items.map(item => {
    const doc = sourceBoundDocument(item);
    return doc
      ? {
          id: item.evidenceId,
          topic: 'imported document',
          title: doc.title,
          examDate: doc.examDate,
        }
      : {
          id: item.evidenceId,
          topic: JSON.parse(item.content.slice('health_context: '.length))
            .topic,
        };
  });
  if (compact) {
    // Fixed tuple arity carries the same ordered IDs and topic/title/date.
    // A null document date still means unknown; never substitute import time.
    return [
      {
        role: 'user',
        content: JSON.stringify({
          request: input.request,
          fields: 'Health [ID,topic]; imported document [ID,title,exam date].',
          completedSources: completedSources.map(row =>
            'title' in row
              ? [row.id, row.title, row.examDate]
              : [row.id, row.topic],
          ),
          ...(input.evidence.coverage.some(row => row.truncated)
            ? { documentRead: 'Result-limited.' }
            : {}),
          decision:
            'Read requested material not listed here; unlisted sources are unread.',
        }),
      },
    ];
  }
  return [
    {
      role: 'user',
      content: JSON.stringify({
        request: input.request,
        completedSources,
        ...(input.evidence.coverage.some(row => row.truncated)
          ? {
              documentRead: 'Result-limited. Unlisted documents were not read.',
            }
          : {}),
        decision:
          'Search any further requested topic or relevant document before selecting source-bound values. A source not listed here has not been read.',
      }),
    },
  ];
}

/** The isolated document selector only needs its exact excerpt, title and
 * date. The complete evidence and covered scope stay on the atomic final run. */
export function scopedSummaryDocumentMessages(
  input: TaskResponderInput,
  properties: unknown,
  ownsDocument?: (item: EvidenceItem) => boolean,
): readonly LanguageModelMessage[] | undefined {
  const [item] = input.evidence.items;
  if (
    input.research?.canRequestEvidence !== false ||
    input.resultPartition?.sourceKind !== 'personal_record' ||
    !item ||
    input.evidence.items.length !== 1 ||
    !ownsDocument?.(item) ||
    !object(properties) ||
    !properties.documentSummaries ||
    properties.sections
  )
    return;
  const document = sourceBoundDocument(item);
  if (!document) return;
  return [
    {
      role: 'user',
      content: JSON.stringify({
        request: input.request,
        document,
        selection:
          'Choose include or omit for relevance. The app copies the original lines and confirmed exam date.',
      }),
    },
  ];
}
