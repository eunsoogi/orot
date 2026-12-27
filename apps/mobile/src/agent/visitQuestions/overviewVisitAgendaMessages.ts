import type { TaskResponderInput } from '@orot/agent-runtime';
import { healthSleepAwakeConflict } from '../../healthEvidence/healthContext/observationSemantics';
import { asQuestionObject } from './questionShape';
import { numericFacts } from './questionFacts';
import {
  latestObservedCivilDay,
  latestObservedVisitDate,
} from './questionLatestDatedEvidence';
import { stages } from '../../aiFeatures/integration/healthContextDisplay';
import { materialValues } from '../../aiFeatures/integration/materialValues';
import { materialConceptWord } from '../../aiFeatures/integration/materialWords';
import { readableAmount } from '../../aiFeatures/integration/readableHealthMaterial';

function entries(value: unknown) {
  return Array.isArray(value)
    ? value.map(asQuestionObject).filter(r => r !== null)
    : [];
}

function nonemptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function labels(value: unknown, field: string) {
  return [
    ...new Set(
      entries(value)
        .map(row => row[field])
        .filter(nonemptyText),
    ),
  ];
}

/** Keep each checked series and its exact latest observation. Use the words
 * of the health material (not the rounded chart display) and name the
 * local day the fact check accepts, never a raw UTC instant. No totals, comparisons, or new clinical claims are inferred. */
function measuredTopics(quantities: unknown, period: unknown) {
  return entries(quantities).flatMap(row => {
    const { concept, unit } = row;
    if (!nonemptyText(concept)) return [];
    const label = materialConceptWord(concept);
    const latest = asQuestionObject(row.latest);
    if (
      !latest ||
      typeof latest.amount !== 'number' ||
      !Number.isFinite(latest.amount) ||
      !nonemptyText(unit)
    )
      return [{ label }];
    const date = latestObservedCivilDay(period, latest);
    if (!date) return [{ label }];
    const value = readableAmount(latest.amount, unit, concept);
    // Pair a value with its day only when the fact check accepts that pair. A
    // bare count has no unit to prove, so naming its day would refuse the reply.
    const [proven] = latestObservedVisitDate(period, row, numericFacts);
    if (![...numericFacts(value)].every(fact => proven?.numbers.has(fact)))
      return [{ label, latest: { value } }];
    return [{ label, latest: { value, date } }];
  });
}

type VisitMedicationTopic = { name: string; useEvidence: string };

function medicationUseEvidencePrefix(value: string) {
  switch (value) {
    case 'recorded_doses_in_period':
      return 'R:';
    case 'catalog_only':
      return 'C:';
    case 'user_confirmed_current_use':
      return 'U:';
    case 'prescription_only':
      return 'P:';
  }
}

/** An explicit per-name prefix preserves the full name, status and source order. */
function prefixedMedicationNames(records: readonly VisitMedicationTopic[]) {
  const useEvidenceByPrefix: Record<string, string> = {};
  const names: string[] = [];
  for (const { name, useEvidence } of records) {
    const prefix = medicationUseEvidencePrefix(useEvidence);
    if (!prefix) return;
    useEvidenceByPrefix[prefix] = useEvidence;
    names.push(prefix + name);
  }
  return { useEvidenceByPrefix, names };
}

function topicSummary(shown: string) {
  const content = materialValues(shown);
  const prefix = 'health_context: ';
  if (!content.startsWith(prefix)) return;
  let period: ReturnType<typeof asQuestionObject>;
  try {
    period = asQuestionObject(JSON.parse(content.slice(prefix.length)));
  } catch {
    return;
  }
  const topic = period?.topic;
  switch (topic) {
    case 'measurements':
    case 'activity': {
      const quantities = measuredTopics(period?.quantities, period?.period);
      if (quantities.length) return { topic, quantities };
      break;
    }
    case 'symptoms': {
      const descriptions = labels(
        asQuestionObject(period?.symptoms)?.latest,
        'description',
      );
      if (descriptions.length) return { topic, descriptions };
      break;
    }
    case 'medications': {
      const records = entries(period?.medications).flatMap(row =>
        nonemptyText(row.name) && nonemptyText(row.useEvidence)
          ? [{ name: row.name, useEvidence: row.useEvidence }]
          : [],
      );
      // Three rows already save more repeated field names than the column
      // header costs. Keep every name and use-evidence string in source order.
      if (records.length >= 3) {
        const byColumn = {
          topic,
          medicationsByColumn: {
            columns: ['name', 'useEvidence'],
            rows: records.map(row => [row.name, row.useEvidence]),
          },
        };
        const prefixedNames = prefixedMedicationNames(records);
        if (prefixedNames) {
          const byPrefix = {
            topic,
            medicationsByUseEvidencePrefix: prefixedNames,
          };
          if (JSON.stringify(byPrefix).length < JSON.stringify(byColumn).length)
            return byPrefix;
        }
        return byColumn;
      }
      if (records.length) return { topic, records };
      break;
    }
    case 'sleep': {
      const sleep = asQuestionObject(period?.sleep);
      if (!sleep) break;
      const recorded = Object.entries(
        asQuestionObject(sleep.stageMinutes) ?? {},
      )
        .filter(([, value]) => typeof value === 'number' && value > 0)
        .map(([stage]) => stages[stage] ?? stage);
      return {
        topic,
        ...(recorded.length ? { stages: recorded } : {}),
        ...(Array.isArray(period?.limitations) &&
        period.limitations.includes(healthSleepAwakeConflict)
          ? { limitation: healthSleepAwakeConflict }
          : {}),
      };
    }
  }
}

/** A closed agenda writer sees exact aliases, compact checked observations and
 * other source-owned topics, not a second copy of full period data. Validation
 * and source links still use the original records. */
export function overviewVisitAgendaMessages(input: TaskResponderInput) {
  const topics = input.evidence.items.map(item => {
    const topic = topicSummary(item.content);
    return topic && ([item.evidenceId, item.reviewState, topic] as const);
  });
  if (!topics.length || topics.some(topic => !topic)) return;
  const context = asQuestionObject(input.context);
  const agenda = [
    context?.title,
    context?.clinicLabel,
    context?.reason,
    context?.note,
  ].filter(nonemptyText);
  return [
    {
      role: 'user' as const,
      content: [
        input.request,
        agenda.length && 'Visit context: ' + JSON.stringify(agenda),
        'Record topics [evidenceId,review,topic]: ' + JSON.stringify(topics),
        'Put one of these exact displayed evidence IDs in its evidenceIds: ' +
          input.evidence.items.map(item => item.evidenceId).join(', ') +
          '. Never copy an ID into questionText or rationale: write the observation in words, without parentheses.',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];
}
