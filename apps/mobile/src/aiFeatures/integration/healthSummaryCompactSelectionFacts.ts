import type { TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, LanguageModelMessage } from '@orot/model-runtime';

const prefix = 'health_context: ';
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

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
function columnValues(
  source: Record<string, unknown>,
  fields: readonly string[],
) {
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
        ? columnValues(
            {
              ...series,
              comparison: object(series.comparison)
                ? columnValues(series.comparison, comparisonFields)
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
        const { effectiveTime, ...row } = record;
        delete row.sourceKind;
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
