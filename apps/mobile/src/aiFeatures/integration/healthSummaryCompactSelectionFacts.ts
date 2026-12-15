import { medicationSelectionGuide } from './healthSummaryScopedMedication';
import { computedSummaryLimitations } from '../../diseaseHypotheses/computedSummaryLimitations';
import type { TaskResponderInput } from '@orot/agent-runtime';
import { compactSummaryMedicationPromptRows } from './healthSummaryMedicationPresentation';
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
function compactProjectedFacts(
  source: Record<string, unknown>,
  deferNames: boolean,
) {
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
  if (Array.isArray(source.medications))
    Object.assign(
      facts,
      compactSummaryMedicationPromptRows(source.medications, deferNames),
    );
  if (object(source.sleep))
    facts.sleep = pick(
      source.sleep,
      'semantics recordedDays observedAsleepSeconds meanRecordedDailyMinutes stageMinutes overlappingStageMinutes',
    );
  if (object(source.symptoms)) facts.symptoms = source.symptoms;
  return facts;
}
function promptBody(message: LanguageModelMessage) {
  if (message.role !== 'user' || typeof message.content !== 'string') return;
  try {
    const value: unknown = JSON.parse(message.content);
    return object(value) ? value : undefined;
  } catch {
    return;
  }
}
function isSelectionPlan(body: Record<string, unknown> | undefined) {
  return (
    object(body?.outputPlan) &&
    body.outputPlan.format === 'source_bound_statistic_selections'
  );
}
/** The private Summary's typed final contract already renders exact source
 * facts; remove repeated source framing only from provider prompt rows. */
export function compactOwnedSummaryFacts(
  messages: readonly LanguageModelMessage[],
  input: TaskResponderInput,
  schema: JsonObject,
  owns: (item: TaskResponderInput['evidence']['items'][number]) => boolean,
  deferMedicationNames = false,
  hasWitnessedSiblingDocumentPage = false,
  medicationSelectorId?: string,
): readonly LanguageModelMessage[] {
  if (
    !object(schema.properties) ||
    Object.hasOwn(schema.properties, 'sections') ||
    !object(schema.properties.recordSummaries)
  )
    return messages;
  const users = messages.filter(message => message.role === 'user');
  const facts = users.length === 2 ? promptBody(users[0]!) : undefined;
  const plan = users.length === 2 ? promptBody(users[1]!) : undefined;
  const oneFactsAndPlan =
    !Object.hasOwn(schema.properties, 'documentSummaries') &&
    Array.isArray(facts?.records) &&
    !isSelectionPlan(facts) &&
    isSelectionPlan(plan) &&
    !!plan &&
    !Object.hasOwn(plan, 'records');
  // The merged run retains full coverage and source limitations.
  const scopedTopic =
    input.resultPartition?.sourceKind === 'personal_record' &&
    input.evidence.items.length === 1 &&
    (hasWitnessedSiblingDocumentPage ||
      input.evidence.coverage.every(
        row => !row.unavailable && !row.truncated && !row.gaps.length,
      )) &&
    !input.evidence.conflicts.length &&
    !Object.hasOwn(schema.properties, 'documentSummaries');
  let compactRecordOnlyPlan = false;
  return messages.flatMap<LanguageModelMessage>(message => {
    const body = promptBody(message);
    if (!body) return [message];
    try {
      if (isSelectionPlan(body))
        return compactRecordOnlyPlan && message === users[1]
          ? []
          : [
              {
                ...message,
                content: JSON.stringify({
                  selection:
                    'Use required schema choices and exact citations. App renders original values and document lines. Select relevant documents and only supported optional notes.',
                }),
              },
            ];
      if (!Array.isArray(body.records)) return [message];
      const projectedIds = new Set<string>();
      const periods: unknown[] = [];
      const limitations: unknown[] = [];
      const index = (values: unknown[], value: unknown) => {
        const key = JSON.stringify(value);
        const i = values.findIndex(entry => JSON.stringify(entry) === key);
        return i === -1 ? values.push(value) - 1 : i;
      };
      let medicationGuide: string | undefined;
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
        const perTopic = scopedTopic && source.topic === 'measurements';
        projectedIds.add(record.evidenceId);
        const { effectiveTime, ...row } = record;
        delete row.sourceKind;
        const projected = compactProjectedFacts(
          source,
          scopedTopic && deferMedicationNames,
        );
        medicationGuide = medicationSelectionGuide(
          medicationSelectorId,
          record.evidenceId,
          projected,
        );
        return {
          ...row,
          ...(effectiveTime == null ? {} : { effectiveTime }),
          content: {
            ...projected,
            periodIndex: index(periods, source.period),
            limitationIndexes: (perTopic
              ? computedSummaryLimitations(source)
              : source.limitations
            ).map(value => index(limitations, value)),
          },
        };
      });
      if (!periods.length) return [message];
      // The schema and system prompt already carry the selector instructions.
      compactRecordOnlyPlan =
        oneFactsAndPlan &&
        message === users[0] &&
        body.request === input.request &&
        JSON.stringify(body.coverage) ===
          JSON.stringify(input.evidence.coverage) &&
        projectedIds.size === records.length &&
        projectedIds.size === input.evidence.items.length;
      const { coverage, ...factsBody } = body;
      return [
        {
          ...message,
          content: JSON.stringify({
            ...(scopedTopic && compactRecordOnlyPlan && coverage !== undefined
              ? factsBody
              : body),
            records,
            periods,
            limitations,
            ...(medicationGuide ? {} : { quantityFields, comparisonFields }),
            recordIndexes:
              medicationGuide ??
              'Compact rows are personal records. Use listed columns (medications: medicationFields) and original row order. Null is unknown. Period/limit indexes are zero-based.',
          }),
        },
      ];
    } catch {
      return [message];
    }
  });
}
