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

const OBSERVED_TOPICS = new Set([
  'measurements',
  'activity',
  'sleep',
  'symptoms',
  'medications',
]);

function pick(
  item: Record<string, unknown>,
  keys: string,
): Record<string, unknown> {
  return Object.fromEntries(
    keys
      .split(' ')
      .filter(key => Object.hasOwn(item, key))
      .map(key => [key, item[key]]),
  );
}

// Column order is app-owned. A null optional entry is unavailable, never zero.
const quantityFields =
  'concept unit sensorSeries semantics recordedDays sampleCount missingCalendarDays activityContext meanOfRecordedDailyMeans meanRecordedDailySampleSum minimumSample maximumSample latest comparison'.split(
    ' ',
  );
const comparisonFields =
  'method previousDates recentDates previousRecordedDays recentRecordedDays previousMean recentMean difference'.split(
    ' ',
  );
function values(source: Record<string, unknown>, fields: readonly string[]) {
  return fields.map(key => source[key] ?? null);
}

/** Retain all numeric choices, dates, and source-role fields actually used by
 * the app-owned Summary selectors. Full records remain on their original
 * evidence references and continue through the existing source validator. */
function compactProjectedFacts(source: Record<string, unknown>) {
  const facts = pick(
    source,
    'topic calendarDays partialDates omittedSensorSeriesByConcept omittedCatalogOnlyProfiles omittedRecentSymptomEntries',
  );
  if (Array.isArray(source.quantities)) {
    facts.quantities = source.quantities.map(series =>
      object(series)
        ? values(
            {
              ...series,
              comparison: object(series.comparison)
                ? values(series.comparison, comparisonFields)
                : series.comparison,
            },
            quantityFields,
          )
        : series,
    );
    if (Object.hasOwn(source, 'comparisonDates'))
      facts.comparisonDates = source.comparisonDates;
  }
  if (Array.isArray(source.medications)) facts.medications = source.medications;
  if (object(source.sleep))
    facts.sleep = pick(
      source.sleep,
      'semantics recordedDays observedAsleepSeconds meanRecordedDailyMinutes stageMinutes overlappingStageMinutes',
    );
  if (object(source.symptoms)) facts.symptoms = source.symptoms;
  return facts;
}

/** The private Summary's typed final contract already renders exact source
 * facts; remove repeated source framing only from provider prompt rows. */
export function compactOwnedSummaryFacts(
  messages: readonly LanguageModelMessage[],
  input: TaskResponderInput,
  schema: JsonObject,
  owns: (item: TaskResponderInput['evidence']['items'][number]) => boolean,
): readonly LanguageModelMessage[] {
  if (
    !object(schema.properties) ||
    Object.hasOwn(schema.properties, 'sections') ||
    !object(schema.properties.recordSummaries)
  )
    return messages;
  return messages.map(message => {
    if (message.role !== 'user' || typeof message.content !== 'string')
      return message;
    try {
      const body: unknown = JSON.parse(message.content);
      if (!object(body)) return message;
      if (
        object(body.outputPlan) &&
        body.outputPlan.format === 'source_bound_statistic_selections'
      )
        return {
          ...message,
          content: JSON.stringify({
            selection:
              'Use required schema choices and exact citations. App renders original values and document lines. Select relevant documents and only supported optional notes.',
          }),
        };
      if (!Array.isArray(body.records)) return message;
      const periods: unknown[] = [];
      const limitations: unknown[] = [];
      const index = (values: unknown[], value: unknown) => {
        const key = JSON.stringify(value);
        const i = values.findIndex(entry => JSON.stringify(entry) === key);
        return i === -1 ? values.push(value) - 1 : i;
      };
      const records = body.records.map(record => {
        if (
          !object(record) ||
          typeof record.evidenceId !== 'string' ||
          typeof record.content !== 'string' ||
          !record.content.startsWith(prefix)
        )
          return record;
        const originals = input.evidence.items.filter(
          item => item.evidenceId === record.evidenceId,
        );
        const original = originals[0];
        if (
          originals.length !== 1 ||
          !original ||
          original.sourceKind !== 'personal_record' ||
          record.sourceKind !== original.sourceKind ||
          record.content !== original.content ||
          !owns(original)
        )
          return record;
        const source: unknown = JSON.parse(record.content.slice(prefix.length));
        if (
          !object(source) ||
          typeof source.topic !== 'string' ||
          !OBSERVED_TOPICS.has(source.topic) ||
          !object(source.period) ||
          !Array.isArray(source.limitations) ||
          Object.hasOwn(source, 'doseHistory')
        )
          return record;
        const { sourceKind, effectiveTime, ...row } = record;
        return {
          ...row,
          ...(effectiveTime == null ? {} : { effectiveTime }),
          content: {
            ...compactProjectedFacts(source),
            periodIndex: index(periods, source.period),
            limitationIndexes: source.limitations.map(value =>
              index(limitations, value),
            ),
          },
        };
      });
      if (!periods.length) return message;
      return {
        ...message,
        content: JSON.stringify({
          ...body,
          records,
          periods,
          limitations,
          quantityFields,
          comparisonFields,
          recordIndexes:
            'Compact rows are personal records. Listed columns; null is unknown. Period/limit indexes are zero-based.',
        }),
      };
    } catch {
      return message;
    }
  });
}
