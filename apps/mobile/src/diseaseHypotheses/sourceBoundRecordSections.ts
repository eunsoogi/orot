import { t } from '../i18n';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import type { TaskResponderInput } from '@orot/agent-runtime';
import { structuredSummaryFacts } from './summaryFactValidation';
import {
  computedTopicChoices,
  renderComputedSymptomSummary,
} from './computedTopicChoices';
import { computedSummaryLimitations } from './computedSummaryLimitations';
import {
  renderStatisticChoices,
  statisticChoiceSchema,
  statisticSourcePeriod,
  type StatisticChoice,
} from './computedStatisticChoice';
import {
  documentSelectionSchema,
  sourceBoundDocument,
  sourceBoundRecordDocuments,
  renderDocumentSections,
} from './sourceBoundDocumentSections';
import {
  publicSections,
  publicSectionsSchema,
  sourceBoundPublicIds,
} from './sourceBoundPublicSections';

// Display titles are not wire keys; schema identity remains the original topic/source ID.
const titles: Record<string, string> = {
  medications: t('computedTopic.title.medications'),
  measurements: t('computedTopic.title.measurements'),
  activity: t('computedTopic.title.activity'),
  sleep: t('computedTopic.title.sleep'),
  symptoms: t('computedTopic.title.symptoms'),
};
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Required fields need an actual supplied anchor, never merely a decoded category tag. */
function meaningfulFact(fact: Record<string, unknown>): boolean {
  if (fact.kind === 'health_context_quantity')
    return (
      Array.isArray(fact.amounts) &&
      fact.amounts.some(
        amount => typeof amount === 'number' && Number.isFinite(amount),
      )
    );
  if (fact.kind === 'health_context_symptoms')
    return typeof fact.entryCount === 'number' && fact.entryCount > 0;
  if (fact.kind === 'health_context_sleep')
    return typeof fact.minutes === 'number' && Number.isFinite(fact.minutes);
  if (
    fact.kind === 'medication_definition' ||
    fact.kind === 'medication_assertion'
  )
    return (
      typeof fact.medicationName === 'string' &&
      fact.medicationName.trim().length > 0
    );
  return false;
}

/** Use required source-bound fields only for a final group of app-computed topics
 * and imported medical document excerpts. A document excerpt must not switch the
 * whole group back to free prose: that contract is the one the on-device model
 * failed before source selectors existed. Empty topics need no fabricated
 * section. Unknown/raw formats retain the original task contract. */
export function sourceBoundRecordTopics(input: TaskResponderInput) {
  // Active with or without a result partition: only a public-source group of
  // a partitioned provider is left to the wrapped task.
  if (
    (input.resultPartition &&
      input.resultPartition.sourceKind !== 'personal_record') ||
    !input.evidence.items.length
  )
    return;
  const publicIds = sourceBoundPublicIds(input);
  const topics: {
    id: string;
    title: string;
    choices: StatisticChoice[];
    source: Record<string, unknown>;
    limitations: string[];
  }[] = [];
  let documents = 0;
  for (const item of input.evidence.items) {
    if (sourceBoundDocument(item)) {
      documents++;
      continue;
    }
    if (publicIds.includes(item.evidenceId)) continue;
    if (
      item.sourceKind !== 'personal_record' ||
      !item.content.startsWith('health_context: ')
    )
      return;
    try {
      const value: unknown = JSON.parse(
        item.content.slice('health_context: '.length),
      );
      if (
        !object(value) ||
        typeof value.topic !== 'string' ||
        !Object.prototype.hasOwnProperty.call(titles, value.topic)
      )
        return;
      const meaningful = structuredSummaryFacts(item.content).some(
        meaningfulFact,
      );
      if (meaningful) {
        const choices = computedTopicChoices(value);
        if (!choices.length) return;
        topics.push({
          id: item.evidenceId,
          title: titles[value.topic]!,
          choices,
          // Schema/eligibility checks must not build calendar boundaries on stream prefixes.
          source: value,
          limitations: computedSummaryLimitations(value),
        });
      }
    } catch {
      return;
    }
  }
  return topics.length || documents ? topics : undefined;
}

/** Every source and meaningful series has a required selector. The model chooses
 * the statistic; the app binds original values, role labels and citations before normal validation. */
export function sourceBoundRecordSchema(
  input: TaskResponderInput,
  base: JsonObject,
): JsonObject | undefined {
  const topics = sourceBoundRecordTopics(input);
  if (!topics) return;
  const documents = sourceBoundRecordDocuments(input);
  const publicSources = sourceBoundPublicIds(input).length > 0;
  return {
    type: 'object',
    required: [
      'recordSummaries',
      ...(documents.length ? ['documentSummaries'] : []),
    ],
    additionalProperties: false,
    properties: {
      recordSummaries: {
        type: 'object',
        required: topics.map(topic => topic.id),
        additionalProperties: false,
        properties: Object.fromEntries(
          topics.map(topic => [topic.id, statisticChoiceSchema(topic.choices)]),
        ),
      },
      ...(documents.length
        ? { documentSummaries: documentSelectionSchema(documents) }
        : {}),
      ...(publicSources ? { sections: publicSectionsSchema(base) } : {}),
      coverageNotes: (base.properties as JsonObject).coverageNotes!,
    },
  };
}

export const maxSummaryCharacters = 1200;

/** Selectors are checked before bounded presentation; a long quote cannot
 * turn an otherwise valid app-rendered symptom section into a model failure. */
export function renderRecordTopic(
  value: unknown,
  topic: NonNullable<ReturnType<typeof sourceBoundRecordTopics>>[number],
): string | undefined {
  const period = statisticSourcePeriod(topic.source);
  const available = maxSummaryCharacters - (period ? period.length + 1 : 0);
  const rendered = renderStatisticChoices(value, topic.choices, available);
  if (!rendered) return;
  const text =
    topic.source.topic === 'symptoms' && rendered.length > available
      ? renderComputedSymptomSummary(topic.source, available)
      : rendered;
  if (!text || text.length > available) return;
  return [period, text].filter(Boolean).join('\n');
}

/** This is the declared generated-selection contract, not a fallback for rejected prose.
 * Unknown/missing selections fail before any source-bound summary is persisted. */
export function normalizeSourceBoundRecordSummary(
  value: JsonValue,
  input: TaskResponderInput,
): JsonValue | undefined {
  const topics = sourceBoundRecordTopics(input);
  if (!topics) return value;
  if (
    !object(value) ||
    Object.keys(value).some(
      key =>
        ![
          'recordSummaries',
          'documentSummaries',
          'sections',
          'coverageNotes',
        ].includes(key),
    ) ||
    !object(value.recordSummaries)
  )
    return;
  const documentSections = renderDocumentSections(
    value.documentSummaries,
    sourceBoundRecordDocuments(input),
    maxSummaryCharacters,
  );
  const prose = publicSections(value.sections, sourceBoundPublicIds(input));
  if (!documentSections || !prose) return;
  const summaries = value.recordSummaries;
  const ids = topics.map(topic => topic.id);
  if (
    Object.keys(summaries).length !== ids.length ||
    Object.keys(summaries).some(id => !ids.includes(id))
  )
    return;
  const sections = [];
  for (const topic of topics) {
    const text = renderRecordTopic(summaries[topic.id], topic);
    if (!text) return;
    sections.push({
      title: topic.title,
      summary: text,
      supportingEvidence: [topic.id],
      contraryEvidence: [],
      uncertaintyNotes: topic.limitations,
      missingData: [],
    });
  }
  const all: JsonValue[] = [...sections, ...documentSections, ...prose];
  // Omitting every document with no record topic leaves nothing to show.
  if (!all.length) return;
  return {
    sections: all,
    ...(value.coverageNotes !== undefined
      ? { coverageNotes: value.coverageNotes as JsonValue }
      : {}),
  };
}
